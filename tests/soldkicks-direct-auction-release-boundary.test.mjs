import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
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

test('the production build actually executes the direct-auction gate before Next',()=>{
  const {scripts}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  const pipeline=scripts.build.split(' && ');
  assert.ok(pipeline.includes('next build'));
  assert.ok(pipeline.slice(0,pipeline.indexOf('next build'))
    .includes('node scripts/soldkicks-direct-auction-release-boundary.mjs'));
  const script=fileURLToPath(new URL('../scripts/soldkicks-direct-auction-release-boundary.mjs',import.meta.url));
  const blocked=spawnSync(process.execPath,[script],{
    env:{SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved'},encoding:'utf8',
  });
  assert.equal(blocked.status,1);
  assert.match(blocked.stderr,/not ready for live payment/);
});
