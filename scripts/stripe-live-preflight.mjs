import {pathToFileURL} from 'node:url';
import Stripe from 'stripe';
import {createClient} from '@supabase/supabase-js';
import {pinnedSoldKicksProductionAdmin} from '../src/lib/soldkicks-admin-access.mjs';
import {productionStorefrontEnabled} from '../src/lib/storefront-production-rollout.mjs';

import {configuredAlternateLiveSellerPilotProfile,liveSellerPilotStripeContext} from '../src/lib/soldkicks-live-seller-onboarding-pilot.mjs';

const SOLDKICKS_PLATFORM = 'acct_1UhWcfL3kS8Xmdg8';

export async function verifyIndependentPlatform(env, readPlatform) {
  if (env.VERCEL_ENV !== 'production') return 'not-requested';
  if (productionStorefrontEnabled(env)) return 'storefront-only';
  const expected = env.STRIPE_LIVE_PREFLIGHT?.trim();
  if (!expected) return 'not-requested';
  const key = env.STRIPE_LIVE_SECRET_KEY?.trim();
  if (expected !== SOLDKICKS_PLATFORM || env.STRIPE_MODE !== 'test' ||
      !/^(?:rk|sk)_live_[A-Za-z0-9]+$/.test(key ?? '')) {
    throw new Error('verify-config');
  }
  let platform;
  try { platform = await readPlatform(key); }
  catch { throw new Error('verify-platform-read'); }
  if (platform?.id !== SOLDKICKS_PLATFORM || platform.livemode === false ||
      platform.charges_enabled !== true || platform.payouts_enabled !== true) {
    throw new Error('verify-platform');
  }
  return 'platform-only';
}

// Verify the actual restricted key in its production environment without
// creating any Stripe object, enrolling anyone, or logging provider details.
export async function verifyPrivatePilotPlatform(env, readPlatform) {
  if (env.VERCEL_ENV !== 'production' ||
      env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PILOT !== 'enabled') return 'not-requested';
  const ctx = liveSellerPilotStripeContext(env);
  if (!ctx || ctx.platformAccountId !== SOLDKICKS_PLATFORM) throw new Error('verify-pilot-config');
  let platform;
  try { platform = await readPlatform(env[ctx.keyEnvName]); }
  catch { throw new Error('verify-pilot-read'); }
  if (platform?.id !== ctx.platformAccountId || platform.livemode === false ||
      platform.charges_enabled !== true || platform.payouts_enabled !== true) {
    throw new Error('verify-pilot-platform');
  }
  return 'private-pilot-platform-only';
}

export async function verifyPrivatePilotProfile(env, readProfile) {
  if (env.VERCEL_ENV !== 'production' ||
      env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PILOT !== 'enabled') return 'not-requested';
  const ctx = liveSellerPilotStripeContext(env);
  const owner = pinnedSoldKicksProductionAdmin(env);
  const pilotId = env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE;
  if (!ctx || !owner || owner === pilotId) throw new Error('verify-pilot-profile-config');
  const alternate = configuredAlternateLiveSellerPilotProfile(env);
  const approval = env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_CREATE_PROFILE;
  if ((env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_PROFILE && !alternate) ||
      (approval && approval !== alternate)) {
    throw new Error('verify-pilot-profile-config');
  }
  for (const id of alternate ? [pilotId, alternate] : [pilotId]) {
    let user;
    try { user = await readProfile(id); }
    catch { throw new Error('verify-pilot-profile-read'); }
    if (user?.id !== id || typeof user.email_confirmed_at !== 'string' ||
        !Number.isFinite(Date.parse(user.email_confirmed_at))) throw new Error('verify-pilot-profile');
  }
  return 'verified-separate-pilot';
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const readPlatform = key => new Stripe(key, {timeout: 12_000, maxNetworkRetries: 0}).accounts.retrieve();
    const pilot = await verifyPrivatePilotPlatform(process.env, readPlatform);
    const profile = await verifyPrivatePilotProfile(process.env, async id => {
      const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
        {auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(url,init)=>fetch(url,{...init,signal:AbortSignal.timeout(10000)})}});
      const {data,error} = await client.auth.admin.getUserById(id);
      if (error) throw new Error('read-failed');
      return data.user;
    });
    if (profile === 'verified-separate-pilot') {
      console.log('SoldKicks private pilot preflight passed: configured Auth profiles are verified and distinct from the pinned production administrator.');
    }
    if (pilot === 'private-pilot-platform-only') {
      console.log('SoldKicks private pilot preflight passed: restricted key authenticated to the expected live platform. No seller or payment was created.');
    }
    const result = await verifyIndependentPlatform(process.env, readPlatform);
    if (result === 'storefront-only') {
      console.log('SoldKicks storefront-only release: independent Connect preflight remains off.');
    }
    if (result === 'platform-only') {
      console.log('SoldKicks read-only Stripe preflight passed: platform only. Seller, checkout, payout delivery, and auction readiness are not verified by this check.');
    }
  } catch (error) {
    const stage = ['verify-config', 'verify-platform-read', 'verify-platform',
      'verify-pilot-config', 'verify-pilot-read', 'verify-pilot-platform',
      'verify-pilot-profile-config', 'verify-pilot-profile-read', 'verify-pilot-profile'].includes(error?.message)
      ? error.message : 'unknown';
    console.error('SoldKicks Stripe preflight failed:', stage);
    process.exitCode = 1;
  }
}
