import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve(s,c,n){return n(c.parentURL?.endsWith('dropwatch-packet-discovery.ts')&&s==='./dropwatch-calendar'?s+'.ts':s,c);}});
const {packetSnkrsFacts,packetCachedFacts,syncPacketDiscovery}=await import('../src/lib/dropwatch-packet-discovery.ts').finally(()=>hook.deregister());
const now=new Date('2026-12-06T16:00:00Z');
const launch={type:'product-card',restricted:false,title:'Sample sneaker',seo_slug:'sample-sneaker',effective_start_sell_date:'2027-01-12T01:00:00Z',cover_card:{image:'https://example.com/photo.jpg'}};
const cached={product_type:'sneakers',sku:'CODE-100',brand:'Jordan',title:'Sample sneaker',slug:'sample-sneaker',lowest_ask:250,image_url:'https://example.com/photo.jpg'};
test('SNKRS caches only distinct, public, future-window launch facts without images',()=>{
  assert.deepEqual(packetSnkrsFacts({response:{items:[launch,launch,{...launch,restricted:true},{...launch,effective_start_sell_date:'2026-12-06T13:00:00Z'},{...launch,effective_start_sell_date:'2027-02-05T08:00:00Z'}]}},now),
    [{title:launch.title,slug:launch.seo_slug,release_date:'2027-01-11',release_at:'2027-01-12T01:00:00.000Z'}]);
  assert.equal(packetSnkrsFacts({response:{}},now),null);
});
test('cached catalog requires one exact sneaker match and ignores asking price and images',()=>{
  const target={sku:'CODE-100',brand:'Jordan'};
  assert.deepEqual(packetCachedFacts({response:[cached,{...cached,brand:'Nike'}]},target),[{...target,title:cached.title,slug:cached.slug,model:''}]);
  assert.deepEqual(packetCachedFacts({response:[cached,cached]},target),[]);
});
test('real network is never used; independent gates, no claim, exact endpoints and provider hold',async t=>{
  const vals={DROPWATCH_PACKET_FREE_KEY:'pkt_test_fixture',DROPWATCH_PACKET_FREE_HARD_CAP_VERIFIED:'verified',DROPWATCH_PACKET_SOURCE_USE_VERIFIED:'verified'};
  const prev=Object.fromEntries(Object.keys(vals).map(k=>[k,process.env[k]]));
  t.after(()=>{for(const [k,v] of Object.entries(prev)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
  Object.assign(process.env,vals); delete process.env.DROPWATCH_PACKET_SOURCE_USE_VERIFIED;
  let claim, doc={response:{items:[launch]}}, status=200;
  const calls=[];
  const mock=t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(opts.redirect,'error'); assert.match(opts.headers.Authorization,/^Bearer pkt_test_fixture$/);
    return Response.json(doc,{status});
  });
  const client={rpc:(name,args)=>({abortSignal:async()=>{calls.push([name,args]);return {data:name.includes('claim')?claim:null,error:null};}})};
  assert.equal((await syncPacketDiscovery(client,now)).status,'off'); assert.equal(calls.length,0);
  process.env.DROPWATCH_PACKET_SOURCE_USE_VERIFIED='verified';
  assert.equal((await syncPacketDiscovery(client,now)).status,'no-claim');assert.equal(mock.mock.callCount(),0);
  claim=[{lane:'snkrs'}];
  assert.equal((await syncPacketDiscovery(client,now)).status,'cached');
  assert.equal(mock.mock.calls[0].arguments[0].href,'https://api.pckt.sh/v1/snkrs/upcoming?country=US&locale=en');
  assert.equal(calls.at(-1)[1].facts.length,1);
  claim=[{lane:'cached-stockx',release_id:'11111111-1111-1111-1111-111111111111',brand:'Jordan',sku:'CODE-100'}];
  doc={response:[cached]};
  assert.deepEqual(await syncPacketDiscovery(client,now),{status:'cached',lane:'cached-stockx',count:1});
  assert.equal(mock.mock.calls[1].arguments[0].href,'https://api.pckt.sh/v1/catalog/stockx/search?market=US&query=CODE-100&page=1');
  status=426;
  assert.equal((await syncPacketDiscovery(client,now)).status,'provider-hold');
  assert.equal(mock.mock.callCount(),3);
  assert.equal(calls.at(-1)[1].facts,null);
});
