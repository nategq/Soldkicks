import {productionStorefrontEnabled} from '../src/lib/storefront-production-rollout.mjs';
import Stripe from 'stripe';

const expectedAccount = process.env.STRIPE_LIVE_PREFLIGHT?.trim();
const production = process.env.VERCEL_ENV === 'production';
// A storefront-only release explicitly leaves independent Stripe Connect off.
// Existing Official Drops retains its separate (no-charge) build check.
const storefrontOnly = productionStorefrontEnabled(process.env);
if (storefrontOnly) console.log('SoldKicks storefront-only release: independent Connect preflight remains off.');
if (production && !storefrontOnly && expectedAccount && process.env.STRIPE_MODE !== 'live') {
  let stage = 'verify-config';
  let stripe;
  let session;
  let connected;
  const site = 'https://soldkicks.com';
  function reportFailure(error) {
    const code = error?.code;
    const safeCode = typeof code === 'string' && /^[a-z0-9_]{1,50}$/.test(code) ? code : 'unknown_error';
    console.error(`SoldKicks Stripe preflight failed: ${stage} (${safeCode})`);
    process.exitCode = 1;
  }
  try {
    const key = process.env.STRIPE_LIVE_SECRET_KEY?.trim();
    if (!/^acct_[A-Za-z0-9]+$/.test(expectedAccount) || !/^(?:rk|sk)_live_/.test(key ?? '')) {
      throw new Error('Unexpected preflight configuration');
    }
    stripe = new Stripe(key, { timeout: 12_000, maxNetworkRetries: 0 });
    stage = 'verify-platform';
    const platform = await stripe.accounts.retrieve();
    if (platform.id !== expectedAccount || !platform.charges_enabled || !platform.payouts_enabled) {
      throw new Error('Platform mismatch or inactive');
    }
    stage = 'create-unpaid-checkout';
    session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{quantity: 1, price_data: {currency: 'usd', unit_amount: 100,
        product_data: {name: 'SoldKicks internal readiness check'}}}],
      success_url: site + '/profile',
      cancel_url: site + '/profile',
      metadata: {purpose:'soldkicks_no_charge_preflight'},
    });
    if (!session.livemode || session.payment_status !== 'unpaid' || session.status !== 'open') {
      throw new Error('Unexpected checkout state');
    }
    stage = 'create-unsubmitted-express-account';
    connected = await stripe.accounts.create({
      type:'express', country:'US',
      capabilities:{card_payments:{requested:true},transfers:{requested:true}},
      metadata:{purpose:'soldkicks_no_charge_preflight'},
    });
    stage = 'generate-onboarding-link';
    const link = await stripe.accountLinks.create({
      account:connected.id, type:'account_onboarding',
      refresh_url:site+'/profile?view=seller', return_url:site+'/api/stripe/onboard',
    });
    if (new URL(link.url).hostname !== 'connect.stripe.com') throw new Error('Unexpected onboarding URL');
  } catch (error) {
    reportFailure(error);
  } finally {
    if (session && session.status === 'open') {
      stage = 'expire-unpaid-checkout';
      try {
        if ((await stripe.checkout.sessions.expire(session.id)).status !== 'expired') throw new Error('Checkout remained open');
      } catch (error) { reportFailure(error); }
    }
    if (connected) {
      stage = 'delete-unsubmitted-express-account';
      try {
        if (!(await stripe.accounts.del(connected.id)).deleted) throw new Error('Temporary account not deleted');
      } catch (error) { reportFailure(error); }
    }
  }
  if (!process.exitCode) console.log('SoldKicks Stripe preflight passed: platform active; live unpaid checkout and Express onboarding verified; temporary resources cleared.');
}
