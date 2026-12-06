import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve(s,c,n){return n(c.parentURL?.endsWith('dropwatch-kicksdb-discovery.ts')&&s==='./dropwatch-calendar'?s+'.ts':s,c);}});
const {kicksDbDiscoveryFact,syncKicksDbDiscovery}=await import('../src/lib/dropwatch-kicksdb-discovery.ts').finally(()=>hook.deregister());
const row={sku:'CODE-123',brand:'Jordan',title:'Jordan Retro Sample',slug:'jordan-retro-sample',image:'https://x.example/image.jpg'};
const target={release_id:'11111111-1111-1111-1111-111111111111',brand:'Jordan',sku:'CODE-123'};
test('exact brand and SKU or no candidate; image and dates stay untrusted',()=>{
  assert.deepEqual(kicksDbDiscoveryFact({data:[row]},target),{release_id:target.release_id,sku:target.sku,title:row.title,colorway:'',source_url:'https://stockx.com/'+row.slug});
  for(const data of [[row,row],[{...row,brand:'Nike'}],[{...row,sku:'OTHER-12'}],[{...row,slug:'https://evil.test/'}]])assert.equal(kicksDbDiscoveryFact({data},target),null);
});
test('missing credential, quota, and local claim fail closed; valid use only stages facts',async t=>{
  const key='DROPWATCH_KICKSDB_FREE_KEY', gate='DROPWATCH_KICKSDB_FREE_HARD_CAP_VERIFIED', original={[key]:process.env[key],[gate]:process.env[gate]};
  t.after(()=>{for(const k of Object.keys(original)){if(original[k]===undefined)delete process.env[k];else process.env[k]=original[k];}});
  process.env[key]='KICKS-fake-sandbox-123'; delete process.env[gate];
  const calls=[];
  let quota, claim=null;
  const fetch=t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url.toString(),'https://api.kicks.dev/v3/stockx/products?query=CODE-123');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.Authorization,'Bearer '+process.env[key]);
    return Response.json({data:[row]},{headers:quota===undefined?{}:{'x-quota-current':quota}});
  });
  const client={rpc:(name,params)=>({abortSignal:async()=>{calls.push([name,params]);return {data:name.includes('claim')?claim:null,error:null};}})};
  const run=()=>syncKicksDbDiscovery(client,new Date('2026-12-06T15:00:00Z'));
  assert.equal((await run()).status,'off'); assert.equal(calls.length,0);
  process.env[gate]='verified';
  assert.equal((await run()).status,'no-claim'); assert.equal(fetch.mock.callCount(),0);
  claim=[target];
  assert.equal((await run()).status,'provider-hold'); assert.equal(calls.at(-1)[1].fact,null);
  quota='960';
  assert.equal((await run()).status,'provider-hold'); assert.equal(calls.at(-1)[1].fact,null);
  quota='1';
  assert.equal((await run()).status,'cached'); assert.equal(calls.at(-1)[1].fact.title,row.title);
  assert.ok(calls.every(([name])=>['dropwatch_claim_kicksdb_discovery','dropwatch_finish_kicksdb_discovery'].includes(name)));
});
