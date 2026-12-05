import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isolatedOfficialAuctionSandbox} from '../src/lib/official-auction-sandbox-environment.ts';
const env={
  VERCEL_ENV:'preview',VERCEL_URL:'soldkicks-fixture.vercel.app',OFFICIAL_AUCTION_SANDBOX:'enabled',STRIPE_MODE:'test',
  VERCEL_GIT_COMMIT_REF:'soldkicks-smartscan-autoscan',
  OFFICIAL_AUCTION_SANDBOX_SCHEMA_VERIFIED:'verified-20261204211000',
  OFFICIAL_AUCTION_SANDBOX_LISTING_IDS:'22222222-2222-4222-8222-222222222222',
  SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture_only',
  OFFICIAL_AUCTION_SANDBOX_DATABASE_REF:'uorfkmptxsgwdkezacyc',
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY:'sk_test_fictionalkey',OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM:'acct_1UhOA1LgC2aFSiLC',
};
const origin='https://soldkicks-fixture.vercel.app';
test('only an explicitly isolated preview can instantiate the Official Sandbox',()=>{
  assert.ok(isolatedOfficialAuctionSandbox(env,origin));
  for(const diff of [
    {VERCEL_ENV:'production'},{STRIPE_MODE:'live'},{OFFICIAL_AUCTION_SANDBOX:undefined},
    {OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY:'sk_live_fictionalkey'},
    {OFFICIAL_AUCTION_SANDBOX_DATABASE_REF:undefined},
    {VERCEL_GIT_COMMIT_REF:'main'},{OFFICIAL_AUCTION_SANDBOX_SCHEMA_VERIFIED:undefined},
    {OFFICIAL_AUCTION_SANDBOX_LISTING_IDS:'not-a-listing'},{OFFICIAL_AUCTION_SANDBOX_LISTING_IDS:undefined},
    {SUPABASE_SERVICE_ROLE_KEY:undefined},{OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM:'acct_fixture'},
    {NEXT_PUBLIC_SUPABASE_URL:'https://wrong.example.test'},
    {OFFICIAL_AUCTION_SANDBOX_DATABASE_REF:'aloahvgxogdhyflipppr',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
  ])assert.equal(isolatedOfficialAuctionSandbox({...env,...diff},origin),null);
  assert.equal(isolatedOfficialAuctionSandbox(env,'https://soldkicks.com'),null);
  assert.equal(isolatedOfficialAuctionSandbox(env,'https://soldkicks-fixture.vercel.app.untrusted.test'),null);
});
