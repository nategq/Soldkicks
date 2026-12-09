import test from 'node:test';
import assert from 'node:assert/strict';
import {qaMagicLinkOrigin} from '../src/lib/soldkicks-pr155-qa-email-origin.mjs';
const u='https://soldkicks-b0vob2xh0-extra-a4a9.vercel.app';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-open-seller-auctions',VERCEL_GIT_COMMIT_SHA:'b'.repeat(40),VERCEL_URL:new URL(u).host,
 NEXT_PUBLIC_APP_URL:'https://soldkicks-git-codex-soldkicks-staging-extra-a4a9.vercel.app',
 NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',STRIPE_MODE:'test',SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX:'enabled',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:'acct_1UhOA1LgC2aFSiLC'};
test('exact current Sandbox Preview can redeem only a magic link',()=>{
 assert.equal(qaMagicLinkOrigin(env,u,'magiclink'),u);
 for(const type of [null,'invite','signup','recovery']) assert.equal(qaMagicLinkOrigin(env,u,type),null);
 for(const site of ['https://soldkicks.com',env.NEXT_PUBLIC_APP_URL,null])assert.equal(qaMagicLinkOrigin(env,site,'magiclink'),null);
 for(const drift of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{STRIPE_MODE:'live'},
 {NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},{SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved'}])
   assert.equal(qaMagicLinkOrigin({...env,...drift},u,'magiclink'),null);
});
