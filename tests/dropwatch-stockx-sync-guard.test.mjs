import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve(s,c,n){
  return n(c.parentURL?.includes('/src/lib/dropwatch-stockx-sync.ts')&&s.startsWith('./')&&!s.endsWith('.ts')?s+'.ts':s,c);
}});
const {syncStockX,syncStockXScheduled,syncStockXBackfill}=await import('../src/lib/dropwatch-stockx-sync.ts').finally(()=>hook.deregister());
test('StockX never reserves or calls on a rotated key and budget alone, including one-off/backfill',async t=>{
  const env={RAPIDAPI_KEY:'fake',DROPWATCH_RAPIDAPI_KEY_ROTATED:'verified',DROPWATCH_STOCKX_REQUEST_BUDGET:'36',DROPWATCH_STOCKX_IMAGE_RIGHTS:'',DROPWATCH_STOCKX_FREE_HARD_CAP_VERIFIED:''};
  const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  Object.assign(process.env,env);
  t.after(()=>{for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
  const fetch=t.mock.method(globalThis,'fetch',async()=>{assert.fail('Blocked provider calls must not use network');});
  const client={rpc:()=>{assert.fail('A plan guard must precede any budget reservation');}};
  assert.equal((await syncStockXScheduled(client)).status,'provider-cap-unverified');
  assert.equal((await syncStockX(client,new Date(),true)).status,'provider-cap-unverified');
  assert.equal((await syncStockXBackfill(client)).stop,'provider-cap-unverified');
  assert.equal(fetch.mock.callCount(),0);
});
