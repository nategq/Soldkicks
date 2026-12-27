import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {readMultiSellerLaunchStatus} from '../src/lib/soldkicks-multi-seller-launch-status.mjs';

const env={VERCEL_ENV:'production',NEXT_PUBLIC_APP_URL:'https://soldkicks.com',
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',STRIPE_MODE:'test',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
  SOLDKICKS_OPEN_SELLER_LIVE_ONBOARDING:'enabled',SOLDKICKS_OPEN_SELLER_LIVE_KEY:'rk_live_'+randomBytes(24).toString('hex'),
  SOLDKICKS_MULTI_SELLER_AUCTION_BROWSER:'approved',SOLDKICKS_MULTI_SELLER_AUCTION_ROOM_FENCE:'installed',
  SOLDKICKS_MULTI_SELLER_AUCTION_RUNTIME:'approved',SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT:'drain',
  SOLDKICKS_MULTI_SELLER_AUCTION_HOLD_CLEANUP:'approved',SOLDKICKS_MULTI_SELLER_AUCTION_BUYER_KEY:'rk_live_'+randomBytes(24).toString('hex')};
const open={sellerOnboarding:true,liveAuctions:true};
const closed={sellerOnboarding:false,liveAuctions:false};

test('homepage links require both production configuration and the corresponding database control',async()=>{
  assert.deepEqual(await readMultiSellerLaunchStatus({env,readControls:async sha=>{
    assert.equal(sha,env.VERCEL_GIT_COMMIT_SHA);
    return open;
  }}),open);
  assert.deepEqual(await readMultiSellerLaunchStatus({env,readControls:async()=>closed}),closed);
  assert.deepEqual(await readMultiSellerLaunchStatus({env,readControls:async()=>({sellerOnboarding:true,liveAuctions:false})}),
    {sellerOnboarding:true,liveAuctions:false});
  assert.deepEqual(await readMultiSellerLaunchStatus({env:{...env,SOLDKICKS_OPEN_SELLER_LIVE_ONBOARDING:'off'},readControls:async()=>open}),
    {sellerOnboarding:false,liveAuctions:true});
  assert.deepEqual(await readMultiSellerLaunchStatus({env:{...env,VERCEL_ENV:'preview'},readControls:async()=>{
    assert.fail('Preview must not read production launch controls');
  }}),closed);
  assert.deepEqual(await readMultiSellerLaunchStatus({env,readControls:async()=>{throw Error('unavailable');}}),closed);
});

test('home and onboarding expose the correct signed-in destinations',()=>{
  const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
  const home=source('src/app/page.tsx');
  assert.match(home,/sellerOnboarding&&<a href=\{openSellerSetupPath\}[^>]+>Start Selling/);
  assert.match(home,/liveAuctions&&<>\s*<Link href="\/sell\/studio"[^>]+>Host Live Auctions/);
  assert.match(home,/href="\/live-rooms"[^>]+>Join Live Auctions/);
  assert.match(home,/Independent sellers can sign up, connect Stripe, and host live auctions with a 7% platform fee\./);
  assert.doesNotMatch(home,/Independent seller payments are not yet open/);

  const setup=source('src/app/sell/auction-onboarding/page.tsx');
  assert.match(setup,/hasSoldKicksAdminAccess\(user\)\)redirect\('\/sell\/studio'\)/);
  assert.ok(setup.indexOf("redirect('/sell/studio')")<setup.indexOf('await canShowOpenSellerSetup(user)'));
  assert.match(setup,/if\(!production\)notFound\(\)/);
  assert.match(setup,/<OpenSellerSetup email=\{user.email/);
  const landing=source('src/app/auth/studio/route.ts');
  assert.match(landing,/sellerIntent==='1'\?auctionSellerSetupPath:sellerIntent==='profile'\?'\/profile\?view=seller':null/);
  assert.match(landing,/cookies\.set\(auctionSellerIntentCookie,'',/);
});
