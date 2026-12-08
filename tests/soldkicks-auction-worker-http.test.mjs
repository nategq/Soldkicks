import assert from 'node:assert/strict';
import test from 'node:test';
import {activePilot,schedulerHeaders} from './soldkicks-auction-production-config.fixture.mjs';
import {handleAuctionDispatch,handleAuctionWorker} from '../src/lib/soldkicks-auction-worker-http.mjs';
const secret='FixtureOnlySecretFixtureOnlySecret';
const roomId='00000000-0000-4000-8000-000000000001',roundId='00000000-0000-4000-8000-000000000002';
const production={VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET:secret};
const mode='SOLDKICKS_DIRECT_AUCTION_WORKER_MODE';
function request(data={roomId,roundId},bearer=secret){
 return new Request('https://soldkicks.com/api/internal/auction-worker',{method:'POST',
  headers:{authorization:'Bearer '+bearer,'content-type':'application/json'},body:JSON.stringify(data)});
}
test('default, wrong auth and preview never touch DB or provider',async()=>{
 const never=()=>{throw Error('unexpected');};
 for(const [env,req] of [[production,request()],[{...production,[mode]:'verify'},request(undefined,'wrong')],
 [{...production,[mode]:'verify',VERCEL_ENV:'preview'},request()],
 [{...production,[mode]:'live'},request()]]){
  const r=await handleAuctionWorker(req,{env,readExactRound:never,runExactRound:never});
  assert.equal(r.status,404);
 }
});
test('verification does one exact read and never invokes settlement',async()=>{
 let reads=0;
 const r=await handleAuctionWorker(request(),{env:{...production,[mode]:'verify'},
  readExactRound:ids=>{reads++;assert.deepEqual(ids,{roomId,roundId});return ids;},
  runExactRound:()=>{throw Error('unexpected');}});
 assert.equal((await r.json()).state,'verified_read_only');assert.equal(reads,1);
});
test('even explicitly activated candidate rejects payload overrides',async()=>{
 const env=activePilot;
 let ticks=0;
 const deps={env,runExactRound:ids=>{ticks++;assert.deepEqual(ids,{roomId,roundId});return {state:'not_due'};}};
 const invalid=await handleAuctionWorker(request({roomId,roundId,amountCents:123}),deps);
 assert.equal(invalid.status,400);assert.equal(ticks,0);
 assert.equal((await (await handleAuctionWorker(request(),deps)).json()).state,'not_due');
 assert.equal(ticks,1);
});

test('cron automation uses the exact production tuple and a distinct scheduler signature',async()=>{
 let discoveries=0,ticks=0;const pending=[];
 const req=(secret,origin='https://soldkicks.com',method='HEAD')=>new Request(origin+'/api/internal/auction-worker',{
   method,headers:schedulerHeaders(secret),
 });
 const run=(secret,env=activePilot,origin=undefined,method=undefined)=>handleAuctionDispatch(req(secret,origin,method),{
   env,defer:work=>{pending.push(work);},discoverDue:async limit=>{assert.equal(limit,3);discoveries++;return [{roomId,roundId}];},
   runExactRound:async ids=>{assert.deepEqual(ids,{roomId,roundId});ticks++;return {state:'await_signed_terminal'};},
 });
 for(const [secret,env,origin] of [
    [activePilot.SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET,activePilot],
    [activePilot.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET,{...activePilot,SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'verify'}],
    [activePilot.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET,{...activePilot,SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT:'acct_OtherSeller'}],
    [activePilot.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET,{...activePilot,SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY:undefined}],
    [activePilot.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET,activePilot,'https://alias.soldkicks.invalid'],
    ['LegacyDropWatchFixtureSecretOnlyNeverUseThis',activePilot],
 ])assert.equal((await run(secret,env,origin)).status,404);
 assert.equal(discoveries,0);assert.equal(ticks,0);
 assert.equal((await run(activePilot.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET,activePilot,undefined,'GET')).status,404);
 assert.equal(pending.length,0);
 const result=await run(activePilot.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET);
 assert.equal(result.status,202);
 assert.equal(result.headers.get('x-soldkicks-auction-state'),'accepted');
 assert.equal(await result.text(),'');
 assert.equal(discoveries,0);assert.equal(ticks,0);
 await pending.shift()();
 assert.equal(discoveries,1);assert.equal(ticks,1);
});
