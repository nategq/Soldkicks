import test from 'node:test';
import assert from 'node:assert/strict';
import {assertDirectAuctionReleaseBoundary as check} from '../scripts/soldkicks-direct-auction-release-boundary.mjs';

test('production candidate defaults off; build refuses accidental auction live or drain flags',()=>{
  assert.doesNotThrow(()=>check({VERCEL_ENV:'production',STRIPE_MODE:'test'}));
  assert.doesNotThrow(()=>check({VERCEL_ENV:'preview',STRIPE_MODE:'test'}));
  for(const proposed of [
    {SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'live'},
    {SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved'},
    {SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'drain'},
  ]) assert.throws(()=>check(proposed),/not ready/);
});
test('verify-only requires exact hosted production DB and cannot act as rehearsal payment mode',()=>{
  const verify={SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'verify'};
  const url='https://aloahvgxogdhyflipppr.supabase.co';
  assert.throws(()=>check({...verify,VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:url}),/read-only/);
  assert.throws(()=>check({...verify,VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'}),/read-only/);
  assert.doesNotThrow(()=>check({...verify,VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:url}));
});
