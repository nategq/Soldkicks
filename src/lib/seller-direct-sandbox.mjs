// Sandbox adapter primitives only. Deliberately not wired to existing live routes.
const accountPattern = /^acct_[A-Za-z0-9]{4,100}$/;
const orderPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const intentPattern = /^pi_[A-Za-z0-9_]{4,120}$/;
const sessionPattern = /^cs_test_[A-Za-z0-9]{4,120}$/;
const tag = 'soldkicks_seller_direct_sandbox_v1';

export function directSandboxStripeScope(env = process.env) {
  return env.VERCEL_ENV === 'preview' && env.STRIPE_MODE === 'test' &&
    /^(?:sk|rk)_test_[A-Za-z0-9]{8,}$/.test(env.SOLDKICKS_CONNECT_SANDBOX_KEY ?? '') &&
    accountPattern.test(env.SOLDKICKS_CONNECT_SANDBOX_SELLER ?? '') &&
    env.NEXT_PUBLIC_SUPABASE_URL === 'https://uorfkmptxsgwdkezacyc.supabase.co';
}

export function directSandboxEnabled(env = process.env) {
  return directSandboxStripeScope(env) && env.SOLDKICKS_CONNECT_DIRECT_SANDBOX === 'enabled';
}

export function sellerDirectApplicationFee(cents) {
  if (!Number.isSafeInteger(cents) || cents < 50 || cents > 99_999_999) {
    throw new Error('Invalid USD order total');
  }
  return Math.floor((7 * cents + 50) / 100);
}

export function assertSellerDirectSandboxOrder(order, env) {
  if (!directSandboxEnabled(env) || order.isOfficial !== false || order.livemode !== false ||
      order.listingType !== 'buy_now' || order.currency !== 'usd' ||
      order.sellerAccountId !== env.SOLDKICKS_CONNECT_SANDBOX_SELLER || !orderPattern.test(order.id ?? '') ||
      order.feeCents !== sellerDirectApplicationFee(order.totalCents)) {
    throw new Error('Order is outside the independent direct-charge Sandbox');
  }
  return order;
}

export function sellerDirectCheckout(order, account, env) {
  assertSellerDirectSandboxOrder(order, env);
  if (account.id !== order.sellerAccountId || account.country !== 'US' ||
      account.charges_enabled !== true || account.payouts_enabled !== true ||
      account.controller?.fees?.payer !== 'account' ||
      account.controller?.losses?.payments !== 'stripe' ||
      account.controller?.requirement_collection !== 'stripe' ||
      account.controller?.stripe_dashboard?.type !== 'full') {
    throw new Error('Connected account is not eligible for this setup');
  }
  const metadata = {soldkicks_direct_scope: tag, soldkicks_direct_order: order.id};
  // Supply line items and return URLs from the server. Don’t pass a platform
  // Customer or PaymentMethod ID across accounts, or transfer_data/on_behalf_of.
  return {
    checkout: {mode:'payment', allowed_payment_method_types:['card'], metadata,
      payment_intent_data:{application_fee_amount:order.feeCents, metadata}},
    options:{stripeAccount:order.sellerAccountId,idempotencyKey:'direct-sandbox-checkout-'+order.id},
  };
}

// Caller must have verified the connected-account webhook signature separately.
// Session and intent are retrieved using order.sellerAccountId; use the stored
// session ID and a durable compare-and-set reconciliation in the DB.
export function sellerDirectPaidIntent(order, event, session, intent, env) {
  assertSellerDirectSandboxOrder(order, env);
  const marked = object => object.metadata?.soldkicks_direct_scope === tag &&
    object.metadata?.soldkicks_direct_order === order.id;
  if (event.livemode !== false || event.account !== order.sellerAccountId ||
      !['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type) ||
      event.data?.object?.id !== order.sessionId || session.id !== order.sessionId ||
      !sessionPattern.test(session.id ?? '') || session.mode !== 'payment' || session.livemode !== false ||
      session.status !== 'complete' || session.payment_status !== 'paid' || session.currency !== 'usd' ||
      session.amount_total !== order.totalCents || !marked(session) ||
      !intentPattern.test(intent.id ?? '') || session.payment_intent !== intent.id ||
      intent.status !== 'succeeded' || intent.livemode !== false || intent.currency !== 'usd' ||
      intent.amount !== order.totalCents || intent.amount_received !== order.totalCents ||
      intent.application_fee_amount !== order.feeCents || intent.transfer_data != null ||
      intent.on_behalf_of != null || intent.transfer_group != null || !marked(intent)) {
    throw new Error('Direct charge does not match the stored order and seller');
  }
  return intent.id;
}

// Call after matching the paid order; never reverse a destination transfer
// on a direct charge because no destination transfer exists.
export function sellerDirectFullRefund(order, env) {
  assertSellerDirectSandboxOrder(order, env);
  if (!intentPattern.test(order.paymentIntentId ?? '') || order.status !== 'paid') {
    throw new Error('No matched paid direct charge to refund');
  }
  return {
    refund:{payment_intent:order.paymentIntentId, amount:order.totalCents, refund_application_fee:true},
    options:{stripeAccount:order.sellerAccountId,idempotencyKey:'direct-sandbox-full-refund-'+order.id},
  };
}
