import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assertDirectAuctionReleaseBoundary as check} from '../scripts/soldkicks-direct-auction-release-boundary.mjs';

import {activePilot} from './soldkicks-auction-production-config.fixture.mjs';

const prod={
  VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  NEXT_PUBLIC_APP_URL:'https://soldkicks.com',STRIPE_MODE:'test',
};
const verify={SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'verify',SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'verify'};
test('release defaults off; build refuses write-capable and unrecognized settings even when other modes verify',()=>{
  assert.doesNotThrow(()=>check({VERCEL_ENV:'production',STRIPE_MODE:'test'}));
  assert.doesNotThrow(()=>check({VERCEL_ENV:'preview',STRIPE_MODE:'test'}));
  assert.doesNotThrow(()=>check({...prod,...verify,SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'off'}));
  for(const proposed of [
    {SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'live'},
    {SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved'},
    {SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'drain'},
    {SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'enabled'},
    {SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'preview'},
    {SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'VERIFY'},
  ]) assert.throws(()=>check({...prod,...verify,...proposed}),/not ready/);
});
test('either verify-only lane requires exact hosted production database; webhook additionally pins canonical origin',()=>{
  const worker={SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'verify'};
  const webhook={SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'verify'};
  for(const flags of [worker,webhook,verify]){
    assert.doesNotThrow(()=>check({...prod,...flags}));
    assert.throws(()=>check({...prod,...flags,VERCEL_ENV:'preview'}),/read-only/);
    assert.throws(()=>check({...prod,...flags,VERCEL_ENV:undefined}),/read-only/);
    assert.throws(()=>check({...prod,...flags,NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'}),/read-only/);
  }
  assert.doesNotThrow(()=>check({...prod,...worker,NEXT_PUBLIC_APP_URL:undefined}));
  assert.throws(()=>check({...prod,...webhook,STRIPE_MODE:'live'}),/read-only/);
  assert.throws(()=>check({...prod,...webhook,STRIPE_MODE:undefined}),/read-only/);
  assert.doesNotThrow(()=>check({...prod,...worker,STRIPE_MODE:undefined}));
  for(const origin of [undefined,'https://www.soldkicks.com','https://soldkicks.com/','https://soldkicks.com.example.invalid'])
    assert.throws(()=>check({...prod,...webhook,NEXT_PUBLIC_APP_URL:origin}),/read-only/);
});
test('the production build actually executes the direct-auction gate before Next',()=>{
  const {scripts}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  const pipeline=scripts.build.split(' && ');
  assert.ok(pipeline.includes('next build'));
  assert.ok(pipeline.slice(0,pipeline.indexOf('next build'))
    .includes('node scripts/soldkicks-direct-auction-release-boundary.mjs'));
  const script=fileURLToPath(new URL('../scripts/soldkicks-direct-auction-release-boundary.mjs',import.meta.url));
  const run=env=>spawnSync(process.execPath,[script],{env,encoding:'utf8'});
  assert.equal(run({...prod,...verify}).status,0);
  const blocked=run({...prod,...verify,SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'drain'});
  assert.equal(blocked.status,1);
  assert.match(blocked.stderr,/not ready for live payment/);
});

test('one exact pilot can build only with distinct production-scoped credentials',()=>{
  const delegatedPilot={...activePilot,SOLDKICKS_DIRECT_AUCTION_BROADCAST_HOST_PROFILE:'f15640dd-29a2-41d7-b095-53af68694072'};
  assert.doesNotThrow(()=>check(delegatedPilot));
  for(const change of [
    {SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT:'acct_OtherLiveSeller'},
    {SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE:'00000000-0000-4000-8000-000000000001'},
    {SOLDKICKS_DIRECT_AUCTION_BROADCAST_HOST_PROFILE:activePilot.SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE},
    {SOLDKICKS_DIRECT_AUCTION_BROADCAST_HOST_PROFILE:undefined},
    {SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY:activePilot.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY},
    {SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET:activePilot.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_BEARER},
    {SOLDKICKS_DIRECT_AUCTION_WEBHOOK_SECRET:undefined},
    {STRIPE_MODE:'live'},
    {VERCEL_ENV:'preview'},
  ])assert.throws(()=>check({...delegatedPilot,...change}));
});
