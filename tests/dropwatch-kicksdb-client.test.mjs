import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchKicksDbPage,isKicksDbImageUrl,kicksDbPageUrl,normalizeKicksDbProduct} from '../src/lib/dropwatch-kicksdb-client.ts';

const image='https://image.goat.com/1000/attachments/product_template_pictures/images/104/574/787/original/photo.png';
const release={
  brand:'Air Jordan',sku:'CT8012 104',name:'  Air Jordan 11 Retro  ',model:'Jordan 11',colorway:'White / Blue',
  release_date:'2026-12-14T23:59:59.999Z',retail_prices:{USD:210,EUR:250},
  product_type:'sneakers',image_url:image,link:'https://goat.com/sneakers/example?tracking=1',
};
const range={brand:'Jordan',start:'2026-12-01',end:'2027-01-01',page:1};

test('uses the Standard GOAT endpoint with bounded date ranges and a U.S. market',()=>{
  const url=kicksDbPageUrl(range);
  assert.equal(url.origin+url.pathname,'https://api.kicks.dev/v3/goat/products');
  assert.equal(url.searchParams.get('market'),'US');
  assert.equal(url.searchParams.get('sort'),'release_date:asc');
  assert.equal(url.searchParams.get('limit'),'100');
  assert.equal(url.searchParams.get('page'),'1');
  assert.equal(url.searchParams.get('filters'),'(brand = "Air Jordan" OR brand = "Jordan") AND product_type = "sneakers" AND release_date >= "20261201" AND release_date < "20270101"');
  assert.throws(()=>kicksDbPageUrl({...range,start:'2026-02-31'}),/Invalid/);
  assert.throws(()=>kicksDbPageUrl({...range,brand:'Jordan" OR true'}),/Invalid/);
});

test('normalizes GOAT Jordan aliases, exact SKU, date, and explicit US retail only',()=>{
  const normalize=(patch={})=>normalizeKicksDbProduct({...release,...patch},range.brand,range.start,range.end);
  assert.deepEqual(normalize(),{
    brand:'Jordan',model_name:'Air Jordan 11 Retro',colorway:'White / Blue',style_code_sku:'CT8012-104',
    release_date:'2026-12-14',retail_price_cents:21000,source_url:'https://www.goat.com/sneakers/example',image_url:image,
  });
  assert.equal(normalize({release_date:'20261220'}).release_date,'2026-12-20');
  for(const patch of [{release_date:'2026'},{release_date:'2026-12-32'},{release_date:'2027-01-01'},{brand:'Nike'},{product_type:'clothing'},{sku:'A'}]){
    assert.equal(normalize(patch),null);
  }
  assert.equal(normalize({retail_prices:{EUR:99},min_price:99}).retail_price_cents,null);
  assert.equal(normalize({retail_prices:{USD:{amount:99}}}).retail_price_cents,null);
});

test('allows only known public GOAT raster paths',()=>{
  assert.equal(isKicksDbImageUrl(image),true);
  assert.equal(isKicksDbImageUrl('https://image.goat.com/attachments/product_template_additional_pictures/images/a.jpg.jpeg'),true);
  for(const url of [image.replace('https:','http:'),image.replace('image.goat.com','image.goat.com.evil.example'),
    image.replace('image.goat.com','user@image.goat.com'),image.replace('image.goat.com','image.goat.com:81'),
    image.replace('.png','.svg'),'https://image.goat.com/admin/a.jpg']){
    assert.equal(isKicksDbImageUrl(url),false);
  }
});

test('paginates using raw rows and does not log authorization or upstream bodies',async t=>{
  let response=new Response(JSON.stringify({data:[release,{name:'invalid'}],meta:{per_page:2,total:4}}));
  const fetchMock=t.mock.method(globalThis,'fetch',async()=>response);
  assert.deepEqual(await fetchKicksDbPage({...range,apiKey:'fake-key'}),{
    products:[normalizeKicksDbProduct(release,range.brand,range.start,range.end)],hasMore:true,
  });
  const [url,init]=fetchMock.mock.calls[0].arguments;
  assert.equal(url.host,'api.kicks.dev');
  assert.equal(init.headers.Authorization,'Bearer fake-key');
  assert.equal(init.redirect,'error');
  response=new Response('fake-key',{status:429});
  await assert.rejects(fetchKicksDbPage({...range,apiKey:'fake-key'}),{message:'KicksDB catalog request failed (HTTP 429)'});
});
