import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchStockXExact,stockXExactUrl,fetchStockXPage,isStockXImageUrl,normalizeStockXProduct,stockXPageUrl} from '../src/lib/dropwatch-stockx-client.ts';

const image='https://images.stockx.com/images/fixture-product.jpg?fm=webp';
const product={urlKey:'fixture-jordan',title:'Air Jordan Fixture',brand:'Air Jordan',styleId:'CT8012 900',
  category:'sneakers',colorway:'Black/Blue',retailPrice:{amount:235,currency:'USD'},releaseDate:'2026-12-12T15:00:00Z',image};

test('uses Pinto browse and validates documented bounds',()=>{
  const url=stockXPageUrl({brand:'Gucci',page:2});
  assert.equal(url.origin+url.pathname,'https://sneaker-database-stockx.p.rapidapi.com/stockx/browse');
  assert.deepEqual(Object.fromEntries(url.searchParams),{
    query:'Gucci',category:'sneakers',sort:'release_date',country:'US',currency:'USD',limit:'20',page:'2',
  });
  assert.throws(()=>stockXPageUrl({brand:'Jordan',page:26}),/Invalid/);
  assert.throws(()=>stockXPageUrl({brand:'unspecified'}),/Invalid/);
});

test('filters brand and category and retains enrichment without a date',()=>{
  const normalize=patch=>normalizeStockXProduct({...product,...patch},'Jordan');
  assert.deepEqual(normalize({}),{brand:'Jordan',model_name:'Air Jordan Fixture',colorway:'Black/Blue',
    style_code_sku:'CT8012-900',provider_key:'slug:fixture-jordan',release_date:'2026-12-12',retail_price_cents:23500,
    source_url:'https://stockx.com/fixture-jordan',image_url:image});
  assert.equal(normalize({brand:'Nike'}),null);
  assert.equal(normalize({category:'apparel'}),null);
  assert.equal(normalize({releaseDate:'2026-02-30'}).release_date,null);
  assert.equal(normalize({retailPrice:235,lowestAsk:300}).retail_price_cents,null);
  assert.equal(normalize({retailPrice:{amount:235,currency:'EUR'}}).retail_price_cents,null);
});

test('only permitted image paths can be candidates',()=>{
  assert.equal(isStockXImageUrl(image),true);
  for(const value of [image.replace('images.stockx.com','images.stockx.com.bad.example'),
    image.replace('https:','http:'),image.replace('.jpg','.svg'),image.replace('/images/','/admin/'),
    image.replace('/images/','/images/%2f')])assert.equal(isStockXImageUrl(value),false);
});

test('validates vendor envelopes, deduplicates exact sets, and reads subscription allowance',async t=>{
  let response=new Response(JSON.stringify({success:true,data:{items:[product,{...product,releaseDate:'2026-12-13'}]}}),
    {headers:{'x-ratelimit-requests-remaining':'38'}});
  const mock=t.mock.method(globalThis,'fetch',async()=>response);
  const result=await fetchStockXPage({apiKey:'fixture-key',brand:'Jordan'});
  assert.equal(result.products.length,1);
  assert.equal(result.products[0].release_date,'2026-12-13');
  assert.equal(result.remaining,38);
  assert.equal(mock.mock.calls[0].arguments[1].redirect,'error');
  response=new Response(JSON.stringify({success:false,message:'fixture-key'}));
  await assert.rejects(fetchStockXPage({apiKey:'fixture-key',brand:'Jordan'}),{message:'StockX catalog reported a failed response'});
  response=new Response(JSON.stringify({data:{wrong:[]}}));
  await assert.rejects(fetchStockXPage({apiKey:'fixture-key',brand:'Jordan'}),/Invalid StockX catalog result list/);
});

test('accepts product IDs and stock photos without fabricating a SKU',()=>{
  const row=normalizeStockXProduct({title:'Air Jordan Fixture',productId:'upstream-abc123',category:'sneaker',media:{imageUrl:image}},'Jordan');
  assert.equal(row.style_code_sku,null);
  assert.equal(row.provider_key,'id:upstream-abc123');
  assert.equal(row.image_url,image);
  assert.equal(normalizeStockXProduct({title:'Air Jordan Fixture',category:'sneaker',image},'Jordan'),null);
});

test('uses product-by-style and rejects a returned different SKU or brand',async t=>{
  assert.equal(stockXExactUrl('CT8012-900').pathname,'/stockx/product-by-style');
  assert.equal(stockXExactUrl('CT8012-900').searchParams.get('styleId'),'CT8012-900');
  let body={success:true,data:product};
  t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify(body)));
  const args={apiKey:'fixture-key',brand:'Jordan',sku:'CT8012-900'};
  assert.equal((await fetchStockXExact(args)).product.image_url,image);
  body={success:true,data:{...product,styleId:'CT8012-901'}};
  assert.equal((await fetchStockXExact(args)).product,null);
  body={success:true,data:{...product,brand:'Nike'}};
  assert.equal((await fetchStockXExact(args)).product,null);
});

test('supports letter-only New Balance styles without relaxing other brands',()=>{
  assert.equal(stockXExactUrl('UADWHTW','New Balance').searchParams.get('styleId'),'UADWHTW');
  assert.throws(()=>stockXExactUrl('UADWHTW','Nike'),/Invalid/);
  assert.equal(normalizeStockXProduct({...product,brand:'New Balance',styleId:'UADWHTW'},'New Balance').style_code_sku,'UADWHTW');
});

test('StockX 40-call evidence retains the strictest applicable provider buffer',async()=>{
  const {readStockXQuota}=await import('../src/lib/dropwatch-stockx-client.ts');
  const both=new Headers({
    'x-ratelimit-requests-limit':'40',
    'x-ratelimit-requests-remaining':'10',
    'x-ratelimit-requests-reset':'90',
    'x-rate-limit-rapid-free-plans-hard-limit-limit':'40',
    'x-rate-limit-rapid-free-plans-hard-limit-remaining':'4',
    'x-rate-limit-rapid-free-plans-hard-limit-reset':'900',
  });
  assert.deepEqual(readStockXQuota(both),{remaining:4,resetSeconds:900,free40:true});
  both.set('x-ratelimit-requests-remaining','4');
  assert.equal(readStockXQuota(both).resetSeconds,900);
  both.delete('x-rate-limit-rapid-free-plans-hard-limit-reset');
  assert.equal(readStockXQuota(both).resetSeconds,null);
  both.set('x-ratelimit-requests-remaining','7');
  both.set('x-rate-limit-rapid-free-plans-hard-limit-remaining','5');
  assert.deepEqual(readStockXQuota(both),{remaining:5,resetSeconds:90,free40:true});
  both.delete('x-rate-limit-rapid-free-plans-hard-limit-remaining');
  assert.equal(readStockXQuota(both).free40,false);
});

test('full 40 requires the explicit free hard-limit header and its reset',async()=>{
  const {readStockXQuota}=await import('../src/lib/dropwatch-stockx-client.ts');
  const quota=new Headers({'x-ratelimit-requests-limit':'40','x-ratelimit-requests-remaining':'2',
    'x-ratelimit-requests-reset':'3600','x-rate-limit-rapid-free-plans-hard-limit-remaining':'1'});
  assert.equal(readStockXQuota(quota,true).free40,false);
  quota.set('x-rate-limit-rapid-free-plans-hard-limit-limit','40');
  assert.equal(readStockXQuota(quota,true).free40,false);
  quota.set('x-rate-limit-rapid-free-plans-hard-limit-reset','3600');
  assert.deepEqual(readStockXQuota(quota,true),{remaining:1,resetSeconds:3600,free40:true});
  quota.set('x-rate-limit-rapid-free-plans-hard-limit-remaining','0');
  assert.equal(readStockXQuota(quota,true).remaining,0);
});
