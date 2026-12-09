import assert from 'node:assert/strict';
import test from 'node:test';
import {readMultiSellerSandboxGeneratedOrigin as derive} from '../src/lib/soldkicks-multi-seller-auction-sandbox-origin.mjs';
import {issueMultiSellerSandboxBuyerScope as bind} from '../src/lib/soldkicks-multi-seller-auction-sandbox-buyer-scope.mjs';

const host='soldkicks-exact1234-extra-a4a9.vercel.app',origin='https://'+host,platform='acct_1UhOA1LgC2aFSiLC';
const env={VERCEL_URL:host,VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-open-seller-auctions',
 VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),NEXT_PUBLIC_APP_URL:'https://soldkicks.com',
 NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',STRIPE_MODE:'test',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX:'enabled',SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:platform,
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER:'rehearsal',SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS:'rehearsal',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY:['rk','test','SyntheticNeverUsable012345'].join('_')};
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [actorId,hostId,roomId,roundId]=[1,2,3,4].map(id);
const inputs={actorId,roomId,roundId};
const attestation={
 state:'sandbox_browser_verified',databaseRef:'uorfkmptxsgwdkezacyc',origin,platform,livemode:false,
 role:'buyer',...inputs,hostId,sellerAccount:'acct_SyntheticIndependent',
};
test('only trusted generated SoldKicks host can bypass the stale public app URL bootstrap issue',()=>{
 assert.equal(derive(env),origin);
 assert.equal(derive({...env,NEXT_PUBLIC_APP_URL:undefined}),origin);
 for(const wrong of [{VERCEL_URL:'soldkicks-git-soldkicks-open-seller-auctions-extra-a4a9.vercel.app'},
  {VERCEL_URL:'soldkicks-exact1234-extra-a4a9.vercel.app.attacker.test'},{VERCEL_URL:'soldkicks.com'},
  {VERCEL_URL:host+':443'},{VERCEL_URL:'https://'+host},{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_SHA:undefined},
  {VERCEL_GIT_COMMIT_REF:'main'},{NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
  {STRIPE_MODE:'live'},{SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:'acct_UnrelatedPlatform'},
  {SOLDKICKS_MULTI_SELLER_AUCTION_RUNTIME:'approved'},{SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT:'drain'},
  {SOLDKICKS_MULTI_SELLER_AUCTION_WINNER_AUTH:'enabled'}])
  assert.equal(derive({...env,...wrong}),null);
});
test('buyer cannot enter payment scope without branch payments switch and exact generated-origin DB attestation',()=>{
 assert.equal(bind({env,attestation,...inputs}).origin,origin);
 assert.equal(bind({env:{...env,SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS:'off'},attestation,...inputs}),null);
 for(const changed of [{origin:'https://soldkicks.com'},{origin:'https://soldkicks-else12345-extra-a4a9.vercel.app'},
  {role:'seller'},{livemode:true},{databaseRef:'aloahvgxogdhyflipppr'},{actorId:id(9)}])
   assert.equal(bind({env,attestation:{...attestation,...changed},...inputs}),null);
});
