import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertDirectPreview} from '../scripts/seller-direct-preview-boundary.mjs';

const base = {
  VERCEL_GIT_COMMIT_REF: 'soldkicks-direct-connect-qa',
  VERCEL_ENV: 'preview',
  NEXT_PUBLIC_SUPABASE_URL: 'https://uorfkmptxsgwdkezacyc.supabase.co',
  STRIPE_MODE: 'test',
  RESEND_API_KEY: 'disabled-soldkicks-direct-qa-no-mail',
};
test('allows an isolated, disabled bootstrap Preview', () => assert.doesNotThrow(() => assertDirectPreview(base)));
test('does not change production builds on other branches', () => assert.doesNotThrow(() => assertDirectPreview({VERCEL_GIT_COMMIT_REF:'main',VERCEL_ENV:'production'})));
for (const [key,value] of Object.entries({
  VERCEL_ENV:'production',
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  STRIPE_MODE:'live',
  RESEND_API_KEY:'inherited-mail',
  STRIPE_LIVE_CONNECT_WEBHOOK_SECRET:'fake-inherited',
  STRIPE_SECRET_KEY:'rk_live_fixture',
  SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_live_fixture',
  OFFICIAL_LIVE_CHECKOUT_ENABLED:'true',
  LIVE_AUCTION_AUTOPAY_ENABLED:'enabled',
  SOLDKICKS_CONNECT_DIRECT_SANDBOX:'enabled',
})) test(`rejects unexpected ${key}`, () => assert.throws(() => assertDirectPreview({...base,[key]:value})));
test('allows a least-privilege restricted test credential but never a live credential', () => {
  const isolated={...base,SOLDKICKS_CONNECT_DIRECT_SANDBOX:'enabled',
    SOLDKICKS_CONNECT_SANDBOX_KEY:'rk_test_FixtureOnly123',
    SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET:'whsec_fixture',
    SOLDKICKS_CONNECT_SANDBOX_SELLER:'acct_fixture',
    SOLDKICKS_CONNECT_DIRECT_SANDBOX_BUYER_ID:'sandbox-fixture',
    SUPABASE_SERVICE_ROLE_KEY:'sandbox-fixture'};
  assert.doesNotThrow(()=>assertDirectPreview(isolated));
  assert.throws(()=>assertDirectPreview({...isolated,SOLDKICKS_CONNECT_SANDBOX_KEY:'rk_live_FixtureOnly123'}));
});
