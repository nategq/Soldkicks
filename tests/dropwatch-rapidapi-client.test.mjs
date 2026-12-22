import assert from 'node:assert/strict';
import test from 'node:test';
import {fetchRapidApiPage,isRapidApiImageUrl,normalizeRapidApiProduct,rapidApiPageUrl} from '../src/lib/dropwatch-rapidapi-client.ts';

const range={brand:'Jordan',start:'2026-01-01',end:'2027-01-01',page:1};
const original='https://images.stockx.com/images/Example-Studio.jpg';
const row={brand:'Air Jordan',sku:'CT8000 123',name:'Fixture Jordan',colorway:'Orange/Blue',releaseDate:'2026-03-15T00:00:00.000Z',
  retailPrice:200,retailCurrency:'USD',estimatedMarketValue:1000,image:{original}};

test('pins the gateway and applies bounded brand and date parameters',()=>{
  const url=rapidApiPageUrl(range);
  assert.equal(url.origin+url.pathname,'https://the-sneaker-database.p.rapidapi.com/sneakers');
  assert.equal(url.searchParams.get('brand'),'jordan');
  assert.equal(url.searchParams.get('releaseDate'),'gte:2026-01-01');
  assert.equal(url.searchParams.get('sort'),'releaseDate:asc');
  assert.throws(()=>rapidApiPageUrl({...range,brand:'unknown'}),/Invalid/);
});
test('normalizes dated sneakers and never substitutes resale prices or unlabelled currency',()=>{
  assert.deepEqual(normalizeRapidApiProduct(row,range),{
    brand:'Jordan',style_code_sku:'CT8000-123',model_name:'Fixture Jordan',colorway:'Orange/Blue',
    release_date:'2026-03-15',retail_price_cents:20000,source_url:'https://thesneakerdatabase.com/sneakers',image_url:original,
  });
  assert.equal(normalizeRapidApiProduct({...row,retailCurrency:null},range).retail_price_cents,null);
  assert.equal(normalizeRapidApiProduct({...row,retailPrice:0},range).retail_price_cents,null);
  for(const releaseDate of ['2026','2026-02-30','2027-01-01','unknown','']){
    assert.equal(normalizeRapidApiProduct({...row,releaseDate},range),null);
  }
});
test('only accepts known raster URLs and serves an eligible smaller version if necessary',()=>{
  assert.equal(isRapidApiImageUrl(original),true);
  for(const bad of [original.replace('https:','http:'),original.replace('stockx.com','stockx.com.example'),original+'#x',
    original.replace('.jpg','.svg'),original.replace('images.stockx.com','me@images.stockx.com')]){
    assert.equal(isRapidApiImageUrl(bad),false);
  }
  assert.equal(normalizeRapidApiProduct({...row,image:{original:'https://bad.example/a.jpg',thumbnail:original}},range).image_url,original);
});
test('adapts result list pagination, server-only headers and the gateway quota header',async t=>{
  let response=new Response(JSON.stringify({count:200,results:[row]}),{headers:{'x-ratelimit-requests-remaining':'99'}});
  const mock=t.mock.method(globalThis,'fetch',async()=>response);
  assert.deepEqual(await fetchRapidApiPage({...range,apiKey:'test-only'}),{
    products:[normalizeRapidApiProduct(row,range)],hasMore:true,remaining:null,
  });
  assert.equal(mock.mock.calls[0].arguments[1].headers['X-RapidAPI-Host'],'the-sneaker-database.p.rapidapi.com');
  assert.equal(mock.mock.calls[0].arguments[1].headers['X-RapidAPI-Key'],'test-only');
  assert.equal(mock.mock.calls[0].arguments[1].redirect,'error');
  response=new Response(JSON.stringify({count:200,results:[row,{...row,releaseDate:'2027-01-02'}]}));
  assert.equal((await fetchRapidApiPage({...range,apiKey:'test-only'})).hasMore,false);
  response=new Response('test-only',{status:429});
  await assert.rejects(fetchRapidApiPage({...range,apiKey:'test-only'}),{message:'The Sneaker Database catalog request failed (HTTP 429)'});
  response=new Response(JSON.stringify({count:1,results:[row]}),{headers:{'x-rapidapi-mock-response':'true'}});
  await assert.rejects(fetchRapidApiPage({...range,apiKey:'test-only'}),/mock response/);
});

test('bounded upcoming provider pages retain genuine future rows beyond the old sixty-day horizon',async t=>{
  const {dropwatchUpcomingWindow}=await import('../src/lib/dropwatch-calendar.ts');
  const window=dropwatchUpcomingWindow(new Date('2026-12-22T17:00:00Z'));
  const future={...row,sku:'CT8000 456',releaseDate:'2028-04-15T00:00:00.000Z'};
  const opts={brand:'Jordan',start:window.start,end:window.end,page:1};
  assert.equal(rapidApiPageUrl(opts).searchParams.get('releaseDate'),'gte:2026-12-22');
  assert.equal(rapidApiPageUrl(opts).searchParams.get('sort'),'releaseDate:asc');
  const mock=t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({count:300,results:[future]})));
  const result=await fetchRapidApiPage({...opts,apiKey:'fixture-only'});
  assert.equal(mock.mock.calls.length,1);assert.equal(result.products[0].release_date,'2028-04-15');assert.equal(result.hasMore,true);
  assert.equal(normalizeRapidApiProduct({...future,releaseDate:'2100-01-01'},opts),null);
});
