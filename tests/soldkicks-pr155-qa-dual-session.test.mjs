import assert from 'node:assert/strict';
import test from 'node:test';
import {runQaCompetingBids} from '../src/lib/soldkicks-pr155-qa-dual-session.mjs';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-open-seller-auctions',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
 VERCEL_URL:'soldkicks-a1b2c3d4-extra-a4a9.vercel.app',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
 STRIPE_MODE:'test',SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:'acct_1UhOA1LgC2aFSiLC',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX:'enabled',SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER:'rehearsal',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS:'rehearsal'};
const ids=['a0c5507c-c9ee-41c2-a75a-e9203b673dc6','af95767d-7e30-4074-b15b-e8c9cddefd1a',
 '19ea7346-52ca-45c4-a575-f898fd04ed5d','896d353c-2422-4a5e-9f5e-a4e276fc514b'];
test('production, inherited live Stripe key, or reused API session cannot start a test round',async()=>{
 let used=0;const make=()=>({getUser:async()=>{used++;},signOut:async()=>{used++;}});
 const sessions=ids.map(make);
 for(const e of [{...env,VERCEL_ENV:'production'},{...env,STRIPE_SECRET_KEY:'sk_live_never'}]){
  assert.equal((await runQaCompetingBids({env:e,sessions,proveOperator:async()=>true})).state,'unavailable');
 }
 assert.equal((await runQaCompetingBids({env,sessions:Array(4).fill(sessions[0]),proveOperator:async()=>true})).state,'unavailable');
 assert.equal(used,0);
});
test('both rooms must have usable readiness before any start, and each verified Auth session signs out',async()=>{
 let signedOut=0;const sessions=ids.map(id=>({getUser:async()=>({data:{user:{id,email_confirmed_at:'confirmed',is_anonymous:false}}}),
  signOut:async({scope})=>{assert.equal(scope,'local');signedOut++;}}));
 let mutations=0;
 const outcome=await runQaCompetingBids({env,sessions,proveOperator:async()=>true,makeStripe:()=>{throw Error('unreachable');},
  rpc:async(name)=>{if(name.endsWith('browser_actor'))return null;mutations++;return null;}});
 assert.equal(outcome.state,'saved_readiness_missing_or_expired');
 assert.equal(mutations,0);
 assert.equal(signedOut,4);
});
