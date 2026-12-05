import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isolatedOfficialAuctionSandbox} from '../src/lib/official-auction-sandbox-environment.ts';
const env={
  VERCEL_ENV:'preview',VERCEL_URL:'soldkicks-fixture.vercel.app',OFFICIAL_AUCTION_SANDBOX:'enabled',STRIPE_MODE:'test',
  OFFICIAL_AUCTION_SANDBOX_DATABASE_REF:'abcdefghijklmnopqrst',
  NEXT_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',
  OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY:'sk_test_fictionalkey',OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM:'acct_fixture',
};
const origin='https://soldkicks-fixture.vercel.app';
test('only an explicitly isolated preview can instantiate the Official Sandbox',()=>{
  assert.ok(isolatedOfficialAuctionSandbox(env,origin));
  for(const diff of [
    {VERCEL_ENV:'production'},{STRIPE_MODE:'live'},{OFFICIAL_AUCTION_SANDBOX:undefined},
    {OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY:'sk_live_fictionalkey'},
    {OFFICIAL_AUCTION_SANDBOX_DATABASE_REF:undefined},
    {NEXT_PUBLIC_SUPABASE_URL:'https://wrong.example.test'},
    {OFFICIAL_AUCTION_SANDBOX_DATABASE_REF:'aloahvgxogdhyflipppr',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
  ])assert.equal(isolatedOfficialAuctionSandbox({...env,...diff},origin),null);
  assert.equal(isolatedOfficialAuctionSandbox(env,'https://soldkicks.com'),null);
  assert.equal(isolatedOfficialAuctionSandbox(env,'https://soldkicks-fixture.vercel.app.untrusted.test'),null);
});
