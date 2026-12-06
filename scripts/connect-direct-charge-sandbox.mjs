import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';

export function sandboxConfig(env) {
  const key = env.SOLDKICKS_CONNECT_SANDBOX_KEY?.trim();
  const seller = env.SOLDKICKS_CONNECT_SANDBOX_SELLER?.trim();
  if (env.VERCEL_ENV === 'production' || env.STRIPE_MODE !== 'test' ||
      !key?.startsWith('sk_test_') || !/^acct_[A-Za-z0-9]+$/.test(seller ?? '')) {
    throw new Error('Use STRIPE_MODE=test and a dedicated Sandbox key and connected seller. Production is refused.');
  }
  return {key, seller};
}

export function verifySeller(account, seller) {
  if (account.id !== seller || account.country !== 'US' || account.charges_enabled !== true ||
      account.controller?.fees?.payer !== 'account' || account.controller?.losses?.payments !== 'stripe') {
    throw new Error('Sandbox seller is not US charge-enabled with seller-paid Stripe fees and Stripe-managed payment losses.');
  }
}

export function stripeRequest({key, seller}, fetcher = fetch) {
  return async function request(path, {method = 'GET', form, scoped = true, idempotencyKey} = {}) {
    const headers = {Authorization: 'Bearer ' + key};
    if (scoped) headers['Stripe-Account'] = seller;
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const response = await fetcher('https://api.stripe.com/v1/' + path, {
      method, headers, body: form ? new URLSearchParams(form) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (!response.ok) {
      const rawCode = data.error?.code;
      const code = typeof rawCode === 'string' && /^[a-z0-9_]{1,80}$/.test(rawCode) ? rawCode : 'request_failed';
      if (response.status === 402 && code === 'card_declined') return {declined: true};
      throw new Error('Stripe Sandbox request failed (' + response.status + ', ' + code + ').');
    }
    return data;
  };
}

export async function verifyDirectCharge(config, request, runId = randomUUID()) {
  verifySeller(await request('accounts/' + config.seller, {scoped: false}), config.seller);
  const form = {amount:'1000', currency:'usd', 'payment_method_types[]':'card',
    confirm:'true', application_fee_amount:'70', 'metadata[soldkicks_scope]':'connect_sandbox_smoke'};
  async function pay(paymentMethod, label) {
    return request('payment_intents', {method:'POST', form:{...form, payment_method:paymentMethod},
      idempotencyKey:'soldkicks-direct-smoke-' + runId + '-' + label});
  }
  const refusal = await pay('pm_card_chargeDeclined', 'decline');
  if (!refusal.declined) throw new Error('Expected the test decline. No successful-card check was started.');
  const payment = await pay('pm_card_visa', 'success');
  if (payment.livemode !== false || payment.status !== 'succeeded' || !/^pi_[A-Za-z0-9_]+$/.test(payment.id ?? '')) {
    throw new Error('Expected a successful Sandbox intent; no refund was submitted.');
  }
  try {
    if (payment.amount_received !== 1000 || payment.application_fee_amount !== 70 || payment.transfer_data != null) {
      throw new Error('Direct charge did not show the expected gross, 7% fee, and absence of a destination transfer.');
    }
  } finally {
    const refund = await request('refunds', {method:'POST', form:{payment_intent:payment.id, refund_application_fee:'true'},
      idempotencyKey:'soldkicks-direct-smoke-' + runId + '-refund'});
    if (refund.status !== 'succeeded' || refund.amount !== 1000) {
      throw new Error('Sandbox refund did not settle automatically; review the test account.');
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const config = sandboxConfig(process.env);
    await verifyDirectCharge(config, stripeRequest(config));
    console.log('Stripe Sandbox passed: seller-scoped test decline, direct $10 payment, $0.70 application fee, and refund.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Sandbox verification failed.');
    process.exitCode = 1;
  }
}
