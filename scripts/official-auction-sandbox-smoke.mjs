// Operator-only Stripe provider smoke test. This is not an app route and never
// touches Supabase, live credentials, Connect, existing customers or real cards.
// The issued test capture intentionally remains in the isolated test dashboard.
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const args = process.argv.slice(2);
const env = process.env;
const key = env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY;
const accountId = env.OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM;

if (args.length === 0 || (args.length === 1 && args[0] === '--dry-run')) {
  console.log('DRY RUN: no API calls. See this script for dedicated Sandbox requirements.');
} else if (args.length !== 1 || args[0] !== '--run-dedicated-sandbox'
  || env.VERCEL_ENV !== 'preview' || env.OFFICIAL_AUCTION_SANDBOX !== 'enabled'
  || env.OFFICIAL_AUCTION_SANDBOX_SMOKE_CONFIRM !== 'synthetic-fixtures-only'
  || !key || !/^[sr]k_test_[a-zA-Z0-9]{8,}$/.test(key)
  || !accountId || !/^acct_[a-zA-Z0-9]{3,96}$/.test(accountId)) {
  console.error('BLOCKED: required dedicated Sandbox opt-in, test key and pinned platform account were not provided.');
  process.exitCode = 2;
} else {
  let stage = 'SDK initialization';
  const pendingHolds = [];
  let sandbox;
  try {
    // Only load Stripe SDK / adapter after operator consent and test-only checks.
    const { default: Stripe } = await import('stripe');
    const { officialAuctionSandboxStripe, OfficialSandboxUnverifiedHold } = await import('../src/lib/official-auction-sandbox-stripe.ts');
    const stripe = new Stripe(key, { timeout: 10_000, maxNetworkRetries: 0 });
    stage = 'Sandbox account verification';
    if ((await stripe.accounts.retrieve(null)).id !== accountId) throw new Error('mismatched platform');
    sandbox = officialAuctionSandboxStripe(env, provided => {
      if (provided !== key) throw new Error('mismatched test key');
      return stripe;
    });

    const runId = randomUUID();
    const fixtureMeta = { soldkicks_sandbox_smoke_id: runId };
    const opts = label => ({ idempotencyKey: 'soldkicks_official_smoke_' + runId + '_' + label });

    async function expectDecline(call, expected) {
      try {
        await call();
      } catch (error) {
        if (error?.code !== 'card_declined' || (expected && error?.decline_code !== expected)) throw error;
        if (error.payment_intent?.amount_received > 0) throw new Error('decline had captured funds');
        return;
      }
      throw new Error('expected test-card decline absent');
    }

    stage = 'issuer insufficient-funds fixture';
    // Stripe does not allow the insufficient-funds fixture card to attach to a
    // customer. Exercise its exact decline on a separate unattached test intent.
    await expectDecline(() => stripe.paymentIntents.create({
      amount: 500, currency: 'usd', capture_method: 'manual', payment_method: 'pm_card_visa_chargeDeclinedInsufficientFunds',
      allowed_payment_method_types: ['card'], confirm: true, error_on_requires_action: true, metadata: fixtureMeta,
    }, opts('insufficient')), 'insufficient_funds');
    console.log('PASS: Stripe Sandbox returned insufficient_funds; no amount captured.');

    stage = 'synthetic fixture provisioning';
    async function fixture(label, paymentMethod) {
      const customer = await stripe.customers.create({ metadata: fixtureMeta }, opts(label + '_customer'));
      const method = await stripe.paymentMethods.attach(paymentMethod, { customer: customer.id }, opts(label + '_method'));
      if (customer.livemode !== false || method.livemode !== false || method.customer !== customer.id) {
        throw new Error('synthetic fixture verification failed');
      }
      return { customerId: customer.id, paymentMethodId: method.id };
    }
    const [decliner, outbid, winner] = await Promise.all([
      fixture('decliner', 'pm_card_chargeCustomerFail'), fixture('outbid', 'pm_card_visa'), fixture('winner', 'pm_card_visa'),
    ]);
    const listingId = randomUUID();
    const auctionId = randomUUID();
    const hardClose = Date.now() + 30_000;
    const scope = (fixture, amountCents) => ({
      ...fixture, official: true, listingId, auctionId, amountCents, authorizationId: randomUUID(),
      firstAttemptAtMs: Date.now(), closeAtMs: hardClose,
    });

    stage = 'saved-card decline';
    await expectDecline(() => sandbox.authorize(scope(decliner, 500)));
    console.log('PASS: attached Sandbox card declined through the auction adapter.');

    async function hold(scope) {
      try {
        const { intentId } = await sandbox.authorize(scope);
        pendingHolds.push({ scope, intentId });
        return intentId;
      } catch (error) {
        if (error instanceof OfficialSandboxUnverifiedHold) pendingHolds.push({ scope, intentId: error.intentId });
        throw error;
      }
    }

    stage = 'outbid hold release';
    const losingScope = scope(outbid, 500);
    const losingIntent = await hold(losingScope);
    const winningScope = scope(winner, 1000);
    const winningIntent = await hold(winningScope);
    await sandbox.cancel(losingScope, losingIntent);
    await sandbox.cancel(losingScope, losingIntent);
    pendingHolds.splice(0, 1);
    console.log('PASS: losing Sandbox hold canceled and cancellation replay verified.');

    stage = 'winning full capture';
    await sleep(Math.max(0, hardClose - Date.now() + 100));
    const captured = await sandbox.capture(winningScope, winningIntent);
    const replayed = await sandbox.capture(winningScope, winningIntent);
    if (captured.amountCents !== 1000 || replayed.intentId !== captured.intentId || replayed.amountCents !== 1000) {
      throw new Error('winning capture verification failed');
    }
    pendingHolds.length = 0;
    console.log('PASS: full $10.00 synthetic Sandbox capture and replay verified. No app orders or payouts were created.');
  } catch (error) {
    // Raw SDK errors can contain client secrets, payment details, and IDs.
    console.error('STOPPED during ' + stage + '. Review the dedicated Sandbox dashboard before repeating; a network timeout can hide a remote result.');
    const safeTag=value=>/^[A-Za-z_]{1,70}$/.test(value??'')?value:'none';
    console.error('Sandbox smoke diagnostic: '+(Number(error?.statusCode)||'verification')+', '+safeTag(error?.code)+', '+safeTag(error?.param)+'.');
    process.exitCode = 1;
  } finally {
    for (const { scope, intentId } of pendingHolds) {
      try { await sandbox.cancel(scope, intentId); }
      catch { console.error('A known Sandbox authorization needs manual reconciliation in the dedicated Sandbox dashboard.'); }
    }
  }
}
