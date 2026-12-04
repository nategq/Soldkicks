import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const source=x=>'data:text/javascript,'+encodeURIComponent(x);
const seller='aa000000-1111-4111-8111-000000000001';
const listing='bb000000-1111-4111-8111-000000000002';
const state=globalThis.__dropWorker={jobs:[],current:null,notifications:[],finished:[],provider:'sent'};
const aliases={
  'server-only':source('export {};'),
  '@/lib/marketplace-notifications':source(`const s=globalThis.__dropWorker; export const notifyMarketplace=async n=>{s.notifications.push(n);return s.provider};`),
  '@/lib/storefront-drop-policy':new URL('../src/lib/storefront-drop-policy.ts',import.meta.url).href,
  '@/lib/server':source(`
    const s=globalThis.__dropWorker;
    export const admin=()=>({
      rpc(name,args){return {abortSignal:async()=>{if(name==='claim_storefront_scheduled_drops')return {data:s.jobs,error:null};s.finished.push(args);return {data:true,error:null};}};},
      from(){return {select(){return this},eq(){return this},abortSignal(){return this},maybeSingle:async()=>({data:s.current,error:null})};},
    });
    export const db=async()=>({rpc:async()=>({data:[],error:null})});
  `),
};
const hooks=registerHooks({resolve(spec,ctx,next){
  return next(ctx.parentURL?.endsWith('/lib/storefront-drop-worker.ts')&&spec in aliases?aliases[spec]:spec,ctx);
}});
const {runStorefrontDropWorker}=await import('../src/lib/storefront-drop-worker.ts');
hooks.deregister();
const fixture=()=>({listing_id:listing,seller_id:seller,published_at:new Date(Date.now()-1000).toISOString(),
  ends_at:new Date(Date.now()+300000).toISOString(),lease_token:'fixture-scope'});

test('a due and still-open drop sends the exact owner-bound notification and settles its lease',async()=>{
  const job=fixture();
  state.jobs=[job];state.current={seller_id:seller,status:'active',ends_at:job.ends_at};
  const result=await runStorefrontDropWorker();
  assert.deepEqual(result,{claimed:1,sent:1,retrying:0,skipped:0});
  assert.equal(state.notifications[0].userId,seller);
  assert.equal(state.notifications[0].message,'Your sneakers are now live for bidding on SoldKicks!');
  assert.equal(state.notifications[0].href,'/sellers/'+seller+'?listing='+listing);
  assert.deepEqual(state.finished.at(-1),{p_listing:listing,p_lease:'fixture-scope',p_result:'sent'});
});

test('late or early-ended listings never send a misleading live email; provider failures retry',async()=>{
  const job=fixture();
  state.jobs=[job];state.current={seller_id:seller,status:'active',ends_at:job.published_at};
  const previous=state.notifications.length;
  assert.deepEqual(await runStorefrontDropWorker(),{claimed:1,sent:0,retrying:0,skipped:1});
  assert.equal(state.notifications.length,previous);
  assert.equal(state.finished.at(-1).p_result,'skipped');
  state.current.ends_at=job.ends_at;state.provider='retry';
  assert.deepEqual(await runStorefrontDropWorker(),{claimed:1,sent:0,retrying:1,skipped:0});
  assert.equal(state.finished.at(-1).p_result,'retry');
});
