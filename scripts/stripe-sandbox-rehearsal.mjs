// SoldKicks Stripe sandbox rehearsal — one command, test mode only.
//
//   npm run stripe:rehearsal -- --dry-run     # guards + plan, no Stripe calls
//   STRIPE_TEST_SECRET_KEY=sk_test_... \
//   STRIPE_TEST_SELLER_ACCOUNT=acct_... \
//   npm run stripe:rehearsal                  # full hosted sandbox rehearsal
//
// Safety: refuses any live key, refuses any object Stripe returns with
// livemode=true, uses only Stripe test cards, $100.00 amounts, and never
// touches production env or gates. The seller account must be a sandbox /
// test-mode Connect account with card_payments active (charges enabled).
// Evidence (redacted IDs, amounts, statuses) is written as JSON to
// --evidence <path> (default ./stripe-rehearsal-evidence.json) and printed.
//
// Covers: Buy Now direct-charge Checkout session (7% fee, seller context,
// then expire = recovery), auction autopay (platform card cloned to seller,
// off-session direct charge), success / decline / 3DS needs_action /
// pending (processing, never success) / canceled five-state mapping,
// restart/relist eligibility after definitive failure, refund with
// refund_application_fee, and webhook signature verification (+ tamper).
// Hosted Checkout card entry itself cannot be driven by API; pass
// --keep-session to leave the session open and pay it manually with
// 4242 4242 4242 4242, then check the checkout-events webhook.
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export const AMOUNT_CENTS = 10000; // $100.00
export const feeCents = (amount) => Math.floor((amount * 7 + 50) / 100); // 7%, round-half-up

// Mirror of src/lib/live-auction-payment-policy.ts intentLiveState.
export function intentLiveState(intent) {
  if (intent.status === 'succeeded') return 'paid';
  if (intent.status === 'canceled') return 'canceled';
  if (intent.status === 'requires_action' ||
      intent.last_payment_error?.code === 'authentication_required' ||
      intent.last_payment_error?.decline_code === 'authentication_required') return 'needs_action';
  if (intent.status === 'requires_payment_method' && intent.last_payment_error) return 'declined';
  return 'processing'; // pending — must never be shown as success
}
export const restartEligible = (state) =>
  ['declined', 'needs_action', 'canceled'].includes(state);

export function rehearsalConfig(env) {
  const key = env.STRIPE_TEST_SECRET_KEY?.trim() ?? '';
  const seller = env.STRIPE_TEST_SELLER_ACCOUNT?.trim() ?? '';
  if (/^(sk|rk)_live_/.test(key)) throw new Error('REFUSED: live Stripe key. Sandbox/test keys only.');
  if (!/^(sk|rk)_test_[A-Za-z0-9]+$/.test(key))
    throw new Error('Set STRIPE_TEST_SECRET_KEY to a sandbox sk_test_/rk_test_ key (never paste it in chat; use your shell/Vercel Preview env).');
  if (!/^acct_[A-Za-z0-9]+$/.test(seller))
    throw new Error('Set STRIPE_TEST_SELLER_ACCOUNT to the sandbox Connect seller acct_... with card payments active.');
  return {key, seller};
}

const redact = (id) => (typeof id === 'string' && id.length > 8 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id);
function assertTest(obj, label) {
  if (obj && obj.livemode === true) throw new Error(`REFUSED: ${label} returned livemode=true`);
  return obj;
}

export async function runRehearsal({env = process.env, keepSession = false} = {}) {
  const {key, seller} = rehearsalConfig(env);
  const {default: Stripe} = await import('stripe');
  const stripe = new Stripe(key, {timeout: 20000, maxNetworkRetries: 0});
  const sellerOpts = {stripeAccount: seller};
  const run = `sk-rehearsal-${Date.now()}`;
  const evidence = {run, startedAt: new Date().toISOString(), amountCents: AMOUNT_CENTS,
    feeCents: feeCents(AMOUNT_CENTS), seller: redact(seller), steps: []};
  const step = (name, data) => { evidence.steps.push({name, ok: true, ...data});
    console.log(`ok  ${name}`, JSON.stringify(data)); };
  const meta = {soldkicks_rehearsal: run};

  // 0. Seller read-back: test mode, charges/payouts capability.
  const account = assertTest(await stripe.accounts.retrieve(seller), 'seller account');
  step('seller-readback', {account: redact(account.id), livemode: account.livemode ?? false,
    chargesEnabled: account.charges_enabled ?? null, payoutsEnabled: account.payouts_enabled ?? null});
  if (account.charges_enabled === false)
    throw new Error('Sandbox seller cannot accept card payments yet — finish test onboarding (test data) first.');

  // 1. Buy Now: direct-charge Checkout session on the seller account, 7% fee.
  const session = assertTest(await stripe.checkout.sessions.create({
    mode: 'payment', allowed_payment_method_types: ['card'], currency: 'usd',
    line_items: [{quantity: 1, price_data: {currency: 'usd', unit_amount: AMOUNT_CENTS,
      product_data: {name: 'SoldKicks rehearsal sneaker'}}}],
    metadata: {...meta, order_id: run},
    payment_intent_data: {application_fee_amount: feeCents(AMOUNT_CENTS),
      metadata: {...meta, soldkicks_order_id: run}},
    success_url: 'https://soldkicks.com/orders/ordinary',
    cancel_url: 'https://soldkicks.com/orders/ordinary',
  }, {...sellerOpts, idempotencyKey: `${run}-checkout`}), 'checkout session');
  if (!session.id.startsWith('cs_test_')) throw new Error('Checkout session is not a test session');
  step('buynow-checkout-direct-7pct', {session: redact(session.id), status: session.status,
    amountTotal: session.amount_total, url: keepSession ? session.url : '(expired below)'});

  // 2. Recovery: expire the unpaid session (restart/relist path), verify.
  if (!keepSession) {
    const expired = assertTest(await stripe.checkout.sessions.expire(session.id, {}, sellerOpts), 'expired session');
    if (expired.status !== 'expired') throw new Error(`Expected expired session, got ${expired.status}`);
    step('recovery-expire-unpaid-checkout', {session: redact(expired.id), status: expired.status,
      paymentStatus: expired.payment_status});
  }

  // Helper: direct-charge PaymentIntent on seller account, confirm w/ test card.
  async function directIntent(label, paymentMethod, {confirm = true, offSession = false} = {}) {
    const intent = assertTest(await stripe.paymentIntents.create({
      amount: AMOUNT_CENTS, currency: 'usd', allowed_payment_method_types: ['card'],
      application_fee_amount: feeCents(AMOUNT_CENTS),
      metadata: {...meta, soldkicks_auto_order_id: run, rehearsal_case: label},
      ...(paymentMethod ? {payment_method: paymentMethod} : {}),
      ...(confirm ? {confirm: true, ...(offSession ? {off_session: true} : {})} : {}),
    }, {...sellerOpts, idempotencyKey: `${run}-${label}`}), label);
    if (intent.application_fee_amount !== feeCents(AMOUNT_CENTS) || intent.transfer_data)
      throw new Error(`${label}: not a 7% direct charge`);
    return intent;
  }
  async function confirmExpectingError(label, paymentMethod) {
    try { return await directIntent(label, paymentMethod); }
    catch (error) {
      const id = error?.payment_intent?.id ?? error?.raw?.payment_intent?.id;
      if (!id) throw error;
      return assertTest(await stripe.paymentIntents.retrieve(id, {}, sellerOpts), label);
    }
  }

  // 3. Auction autopay: buyer card saved on platform, cloned to seller,
  //    winner-only off-session direct charge. Non-winners are never charged
  //    (no intent is created for them — by construction here and in app code).
  const customer = assertTest(await stripe.customers.create({metadata: meta}), 'customer');
  // Test-card tokens only (pm_card_*); raw card numbers are never sent.
  const cloneTestCard = async (token) => {
    const saved = assertTest(await stripe.paymentMethods.attach(token, {customer: customer.id}), token);
    return assertTest(await stripe.paymentMethods.create(
      {customer: customer.id, payment_method: saved.id}, sellerOpts), `cloned ${token}`);
  };
  const cloned = await cloneTestCard('pm_card_visa');
  const winner = await directIntent('auction-autopay-winner', cloned.id, {offSession: true});
  if (winner.status !== 'succeeded' || intentLiveState(winner) !== 'paid')
    throw new Error(`Auction autopay expected succeeded/paid, got ${winner.status}`);
  step('auction-autopay-direct-7pct', {intent: redact(winner.id), status: winner.status,
    state: intentLiveState(winner), amountReceived: winner.amount_received,
    applicationFee: winner.application_fee_amount, clonedCard: redact(cloned.id)});

  // 4. Decline (4000…0002) -> declined, restart/relist eligible.
  const declinePm = await cloneTestCard('pm_card_chargeDeclined'); // 4000…0002
  const declined = await confirmExpectingError('decline', declinePm.id);
  if (intentLiveState(declined) !== 'declined' || !restartEligible(intentLiveState(declined)))
    throw new Error(`Decline expected declined state, got ${declined.status}`);
  step('decline', {intent: redact(declined.id), status: declined.status, state: 'declined', restartEligible: true});

  // 5. 3DS required (4000…3155) -> needs_action, not sold, restart eligible.
  const threeDsPm = await cloneTestCard('pm_card_authenticationRequired'); // 4000…3184, 3DS
  const needsAction = await confirmExpectingError('three-ds', threeDsPm.id);
  if (intentLiveState(needsAction) !== 'needs_action')
    throw new Error(`3DS expected needs_action, got ${needsAction.status}`);
  step('three-ds-needs-action', {intent: redact(needsAction.id), status: needsAction.status,
    state: 'needs_action', restartEligible: restartEligible('needs_action')});

  // 6. Pending: unconfirmed intent maps to processing — never success.
  const pending = await directIntent('pending', undefined, {confirm: false});
  if (intentLiveState(pending) !== 'processing' || restartEligible(intentLiveState(pending)))
    throw new Error(`Pending expected processing/non-restartable, got ${pending.status}`);
  step('pending-processing-not-success', {intent: redact(pending.id), status: pending.status, state: 'processing'});

  // 7. Canceled: cancel the pending intent -> canceled, restart eligible.
  const canceled = assertTest(await stripe.paymentIntents.cancel(pending.id, {}, sellerOpts), 'canceled intent');
  if (intentLiveState(canceled) !== 'canceled' || !restartEligible('canceled'))
    throw new Error(`Cancel expected canceled, got ${canceled.status}`);
  step('canceled-restart-relist', {intent: redact(canceled.id), status: canceled.status, state: 'canceled', restartEligible: true});

  // 8. Refund the winner charge on the seller account, fee refunded too.
  const refund = assertTest(await stripe.refunds.create({
    payment_intent: winner.id, amount: AMOUNT_CENTS, refund_application_fee: true,
    metadata: {...meta, order_id: run},
  }, {...sellerOpts, idempotencyKey: `${run}-refund`}), 'refund');
  step('refund-with-application-fee', {refund: redact(refund.id), status: refund.status, amount: refund.amount});

  // 9. Webhook signature: valid test header verifies, tampered body fails.
  const secret = ['whsec','FixtureOnlySyntheticRehearsal'].join('_');
  const payload = JSON.stringify({id: 'evt_rehearsal', type: 'checkout.session.completed',
    livemode: false, account: seller, data: {object: {id: session.id, metadata: {order_id: run}}}});
  const header = stripe.webhooks.generateTestHeaderString({payload, secret});
  const event = stripe.webhooks.constructEvent(payload, header, secret);
  let tamperRejected = false;
  try { stripe.webhooks.constructEvent(payload.replace(run, 'tampered'), header, secret); }
  catch { tamperRejected = true; }
  if (event.type !== 'checkout.session.completed' || !tamperRejected)
    throw new Error('Webhook signature verification check failed');
  step('webhook-signature', {verified: true, tamperRejected});

  evidence.finishedAt = new Date().toISOString();
  evidence.result = 'PASS';
  return evidence;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.includes('--dry-run')) {
    console.log('Dry run: no Stripe calls. Plan: seller read-back, Buy Now direct Checkout 7% + expire/recovery,',
      'auction autopay PM-clone off-session, decline, 3DS, pending, canceled/restart, refund+fee, webhook signature.');
    console.log('Run for real with STRIPE_TEST_SECRET_KEY=sk_test_... STRIPE_TEST_SELLER_ACCOUNT=acct_... npm run stripe:rehearsal');
    process.exit(0);
  }
  try {
    const evidence = await runRehearsal({keepSession: args.includes('--keep-session')});
    const outIdx = args.indexOf('--evidence');
    const out = outIdx >= 0 ? args[outIdx + 1] : 'stripe-rehearsal-evidence.json';
    await writeFile(out, JSON.stringify(evidence, null, 2) + '\n');
    console.log(`PASS — evidence written to ${out}`);
  } catch (error) {
    console.error('REHEARSAL FAILED:', error?.message ?? error);
    process.exitCode = 1;
  }
}
