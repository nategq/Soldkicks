import assert from 'node:assert/strict';
import test from 'node:test';
import {handleAuctionWorker} from '../src/lib/soldkicks-auction-worker-http.mjs';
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
 const env={...production,[mode]:'live',SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved',
   STRIPE_MODE:'test',SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE:'00000000-0000-4000-8000-000000000042',
   SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT:'acct_FixtureSeller'};
 let ticks=0;
 const deps={env,runExactRound:ids=>{ticks++;assert.deepEqual(ids,{roomId,roundId});return {state:'not_due'};}};
 const invalid=await handleAuctionWorker(request({roomId,roundId,amountCents:123}),deps);
 assert.equal(invalid.status,400);assert.equal(ticks,0);
 assert.equal((await (await handleAuctionWorker(request(),deps)).json()).state,'not_due');
 assert.equal(ticks,1);
});
