import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {verifyIndependentPlatform, verifyPrivatePilotPlatform, verifyPrivatePilotProfile} from '../scripts/stripe-live-preflight.mjs';
import {verifyOfficialPlatform} from "../scripts/stripe-official-live-preflight.mjs";

// Construct deliberately synthetic placeholders rather than key-shaped source literals.
const fixture=(prefix,mode,suffix)=>[prefix,mode,suffix].join('_');
const id = 'acct_1UhWcfL3kS8Xmdg8';
const env = {
  VERCEL_ENV: 'production', STRIPE_MODE: 'test',
  STRIPE_LIVE_PREFLIGHT: id, STRIPE_LIVE_SECRET_KEY: fixture('rk','live','FixtureOnly'),
};
const verified = {id, charges_enabled: true, payouts_enabled: true};

test('build preflight never contacts Stripe outside an explicitly opted-in production check', async () => {
  let seen = 0;
  for (const context of [{VERCEL_ENV: 'preview'}, {STRIPE_LIVE_PREFLIGHT: ''}]) {
    assert.equal(await verifyIndependentPlatform({...env, ...context}, () => { seen++; }), 'not-requested');
  }
  assert.equal(seen, 0);
});

test('independent Stripe launch preflight reads the platform once without creating checkout or sellers', async () => {
  const calls = [];
  assert.equal(await verifyIndependentPlatform(env, key => {
    calls.push(key);
    return verified;
  }), 'platform-only');
  assert.deepEqual(calls, [fixture('rk','live','FixtureOnly')]);
  const script = readFileSync(new URL('../scripts/stripe-live-preflight.mjs', import.meta.url), 'utf8');
  assert.match(script, /\.accounts\.retrieve\(\)/);
  assert.doesNotMatch(script, /\.checkout\b|\.accountLinks\b|\.(?:create|update|del|expire)\(/);
  assert.match(script, /Seller, checkout, payout delivery, and auction readiness are not verified/);
});

test('wrong accounts, test credentials, and non-isolated global mode fail before reading Stripe', async () => {
  let seen = 0;
  for (const context of [
    {STRIPE_LIVE_PREFLIGHT: 'acct_Wrong'},
    {STRIPE_LIVE_SECRET_KEY: fixture('rk','test','FixtureOnly')},
    {STRIPE_MODE: 'live'},
  ]) {
    await assert.rejects(verifyIndependentPlatform({...env, ...context}, () => { seen++; }), /^Error: verify-config$/);
  }
  assert.equal(seen, 0);
});

test('ineligible or mismatched account reads fail closed and provider details are redacted', async () => {
  for (const row of [{...verified, id: 'acct_Wrong'}, {...verified, charges_enabled: false}, {...verified, payouts_enabled:false}]) {
    await assert.rejects(verifyIndependentPlatform(env, () => row), /^Error: verify-platform$/);
  }
  await assert.rejects(verifyIndependentPlatform(env, () => { throw new Error('sensitive provider detail'); }), /^Error: verify-platform-read$/);
});

const officialEnv={...env,OFFICIAL_LIVE_CHECKOUT_ENABLED:'true',STRIPE_LIVE_CHECKOUT_WEBHOOK_SECRET:['whsec','FixtureOnly'].join('_')};
test('Official Drops build reads the exact live platform once without creating a Checkout session',async()=>{
  const calls=[];
  assert.equal(await verifyOfficialPlatform(officialEnv,key=>{calls.push(key);return verified;}),'platform-only');
  assert.deepEqual(calls,[fixture('rk','live','FixtureOnly')]);
  const script=readFileSync(new URL('../scripts/stripe-official-live-preflight.mjs',import.meta.url),'utf8');
  assert.match(script,/\.accounts\.retrieve\(\)/);
  assert.doesNotMatch(script,/\.checkout\b|\.accountLinks\b|\.(?:create|update|del|expire)\(/);
});
test('Official preflight retains separate live readiness guards and avoids test or disabled reads',async()=>{
  let calls=0;
  for(const c of [{VERCEL_ENV:'preview'},{OFFICIAL_LIVE_CHECKOUT_ENABLED:''}]){
    assert.equal(await verifyOfficialPlatform({...officialEnv,...c},()=>{calls++;}),'not-requested');
  }
  for(const c of [{STRIPE_MODE:'live'},{LIVE_AUCTION_AUTOPAY_ENABLED:'true'},{STRIPE_LIVE_SECRET_KEY:fixture('sk','test','Fixture')},
    {STRIPE_LIVE_CHECKOUT_WEBHOOK_SECRET:''}]){
    await assert.rejects(verifyOfficialPlatform({...officialEnv,...c},()=>{calls++;}),/^Error: verify-config$/);
  }
  assert.equal(calls,0);
  for(const row of [{...verified,id:'acct_Wrong'},{...verified,livemode:false},
    {...verified,charges_enabled:false},{...verified,payouts_enabled:false}]){
    await assert.rejects(verifyOfficialPlatform(officialEnv,()=>row),/^Error: verify-platform$/);
  }
  await assert.rejects(verifyOfficialPlatform(officialEnv,()=>{throw Error('private provider details');}),
    /^Error: verify-platform-read$/);
});

const pilotEnv = {
  ...env,
  NEXT_PUBLIC_APP_URL:'https://soldkicks.com',
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_PILOT:'enabled',
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY:fixture('rk','live','PrivatePilotFixtureKeyOnly'),
};

test('private pilot preflight authenticates with the dedicated restricted key only', async()=>{
  const keys=[];
  assert.equal(await verifyPrivatePilotPlatform(pilotEnv,key=>{keys.push(key);return verified;}),'private-pilot-platform-only');
  assert.deepEqual(keys,[pilotEnv.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY]);
});

test('private pilot preflight performs no read with a disabled gate or an unsafe context', async()=>{
  let calls=0;
  const noCall=()=>{calls++;return verified;};
  for(const opts of [{VERCEL_ENV:'preview'},{SOLDKICKS_LIVE_DIRECT_ONBOARDING_PILOT:''}]){
    assert.equal(await verifyPrivatePilotPlatform({...pilotEnv,...opts},noCall),'not-requested');
  }
  for(const opts of [{STRIPE_MODE:'live'},{NEXT_PUBLIC_SUPABASE_URL:'https://wrong.supabase.co'},
    {SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY:fixture('sk','live','PrivatePilotFixtureKeyOnly')},
    {STRIPE_LIVE_SECRET_KEY:pilotEnv.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY}]){
    await assert.rejects(verifyPrivatePilotPlatform({...pilotEnv,...opts},noCall),/^Error: verify-pilot-config$/);
  }
  assert.equal(calls,0);
});

test('private pilot preflight rejects incorrect platform and hides provider errors', async()=>{
  for(const record of [{...verified,id:'acct_Wrong'},{...verified,livemode:false},{...verified,payouts_enabled:false}]){
    await assert.rejects(verifyPrivatePilotPlatform(pilotEnv,()=>record),/^Error: verify-pilot-platform$/);
  }
  await assert.rejects(verifyPrivatePilotPlatform(pilotEnv,()=>{throw Error('sensitive');}),/^Error: verify-pilot-read$/);
});

test('mobile pilot release validates the separate confirmed account without logging identifiers',async()=>{
  const separate={...pilotEnv,SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:'bbbbbbbb-aaaa-bbbb-cccc-dddddddddddd'};
  const actor={id:pilotEnv.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE,email_confirmed_at:'2026-12-07T12:00:00Z'};
  const calls=[];
  assert.equal(await verifyPrivatePilotProfile(separate,id=>{calls.push(id);return actor;}),'verified-separate-pilot');
  await assert.rejects(verifyPrivatePilotProfile({...separate,SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:actor.id},()=>{calls.push('unsafe');}),/^Error: verify-pilot-profile-config$/);
  await assert.rejects(verifyPrivatePilotProfile(separate,()=>({...actor,email_confirmed_at:null})),/^Error: verify-pilot-profile$/);
  await assert.rejects(verifyPrivatePilotProfile(separate,()=>{throw Error('private provider details');}),/^Error: verify-pilot-profile-read$/);
  assert.deepEqual(calls,[actor.id]);
});

test('the optional second pilot is read-verified and cannot be the first or pinned owner',async()=>{
  const primary=pilotEnv.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE;
  const alternate='53489faf-7aa9-4033-bb67-f99965cc85a9';
  const owner='bbbbbbbb-aaaa-bbbb-cccc-dddddddddddd';
  const key='SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_PROFILE';
  const approval='SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_CREATE_PROFILE';
  const scope={...pilotEnv,SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:owner,[key]:alternate};
  const row=id=>({id,email_confirmed_at:'2026-12-07T12:00:00Z'});
  const reads=[];
  assert.equal(await verifyPrivatePilotProfile(scope,id=>{reads.push(id);return row(id);}), 'verified-separate-pilot');
  assert.deepEqual(reads,[primary,alternate]);
  assert.equal(await verifyPrivatePilotProfile({...scope,[approval]:alternate},row),'verified-separate-pilot');
  for(const wrong of [primary,owner,'owner-approved']){
    await assert.rejects(verifyPrivatePilotProfile({...scope,[approval]:wrong},()=>assert.fail('must not read')), /^Error: verify-pilot-profile-config$/);
  }
  await assert.rejects(verifyPrivatePilotProfile({...scope,[key]:undefined,[approval]:alternate},()=>assert.fail('must not read')), /^Error: verify-pilot-profile-config$/);
  await assert.rejects(verifyPrivatePilotProfile(scope,()=>row(primary)), /^Error: verify-pilot-profile$/);
  await assert.rejects(verifyPrivatePilotProfile(scope,id=>id===alternate?{...row(id),email_confirmed_at:null}:row(id)), /^Error: verify-pilot-profile$/);
  for(const value of [primary,owner,'untrusted@example.invalid']){
    await assert.rejects(verifyPrivatePilotProfile({...scope,[key]:value},()=>assert.fail('must not read')), /^Error: verify-pilot-profile-config$/);
  }
});
