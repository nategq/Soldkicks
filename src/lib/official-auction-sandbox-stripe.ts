import type Stripe from 'stripe';

type Provider = Pick<Stripe, 'accounts' | 'balance' | 'paymentMethods' | 'paymentIntents'>;
type Env = Readonly<Record<string, string | undefined>>;

export type OfficialSandboxAuthorization = Readonly<{
  official: true;
  listingId: string;
  auctionId: string;
  authorizationId: string;
  amountCents: number;
  customerId: string;
  paymentMethodId: string;
  closeAtMs: number;
  firstAttemptAtMs: number;
}>;

// A trusted orchestrator may record this ID and cancel/reconcile it without
// exposing Stripe internals to the browser. Unknown request outcomes still
// require durable same-key reconciliation; do not submit a fresh attempt.
export class OfficialSandboxUnverifiedHold extends Error {
  readonly intentId: string;
  constructor(intentId: string, cause: unknown) {
    super('Official Sandbox authorization was not accepted', { cause });
    this.intentId = intentId;
  }
}

type VerifiedAuthorization = { intentId: string; captureBeforeMs: number };
const expandCharge = { expand: ['latest_charge'] };
const CLOCK_SKEW_MS = 60_000;
const CAPTURE_BUFFER_MS = 60 * 60 * 1000; // default conservative, one hour after hard close
const MAX_AUTH_REPLAY_MS = 22 * 60 * 60 * 1000; // Stripe keys can be pruned after 24h
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const id = (prefix: string, value: string) => new RegExp('^' + prefix + '_[a-zA-Z0-9]{3,96}$').test(value);
const objectId = (value?: string | { id: string } | null) => typeof value === 'string' ? value : value?.id;

function config(env: Env) {
  const key = env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY;
  const account = env.OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM;
  if (env.VERCEL_ENV !== 'preview' || env.OFFICIAL_AUCTION_SANDBOX !== 'enabled'
    || !key || !/^[rs]k_test_[a-zA-Z0-9]{8,}$/.test(key)
    || !account || !id('acct', account)) {
    throw new Error('Official Sandbox auctions are disabled');
  }
  return { key, account };
}

function validate(scope: OfficialSandboxAuthorization) {
  if (scope.official !== true || !uuid.test(scope.listingId) || !uuid.test(scope.auctionId)
    || !uuid.test(scope.authorizationId) || !Number.isSafeInteger(scope.amountCents)
    || scope.amountCents < 500 || scope.amountCents > 1_000_000
    || !id('cus', scope.customerId) || !id('pm', scope.paymentMethodId)
    || !Number.isSafeInteger(scope.closeAtMs) || !Number.isSafeInteger(scope.firstAttemptAtMs)
    || scope.firstAttemptAtMs <= 0 || scope.closeAtMs <= scope.firstAttemptAtMs) {
    throw new Error('Invalid Official Sandbox authorization');
  }
}

const metadata = (scope: OfficialSandboxAuthorization) => ({
  soldkicks_flow: 'official_auction_sandbox_v1',
  soldkicks_listing_id: scope.listingId,
  soldkicks_auction_id: scope.auctionId,
  soldkicks_authorization_id: scope.authorizationId,
  soldkicks_close_at_ms: String(scope.closeAtMs),
  soldkicks_first_attempt_at_ms: String(scope.firstAttemptAtMs),
});
const keyFor = (scope: OfficialSandboxAuthorization, verb: 'authorize' | 'capture' | 'cancel') =>
  'soldkicks_official_auction_sandbox_v1_' + scope.authorizationId + '_' + verb;

function verifyIntent(intent: Stripe.PaymentIntent, scope: OfficialSandboxAuthorization, intentId?: string) {
  const rejectedPaymentMethod=intent.status==='requires_payment_method'&&intent.payment_method===null
    ?intent.last_payment_error?.payment_method?.id
    :undefined;
  if (!id('pi', intent.id) || (intentId && intent.id !== intentId) || intent.livemode !== false
    || intent.currency !== 'usd' || intent.amount !== scope.amountCents || intent.capture_method !== 'manual'
    || objectId(intent.customer) !== scope.customerId
    || (objectId(intent.payment_method) ?? rejectedPaymentMethod) !== scope.paymentMethodId
    || intent.payment_method_types.length !== 1 || intent.payment_method_types[0] !== 'card'
    || intent.on_behalf_of || intent.transfer_data || intent.application_fee_amount != null
    || intent.transfer_group || intent.application
    || Object.entries(metadata(scope)).some(([field, value]) => intent.metadata[field] !== value)) {
    throw new Error('PaymentIntent does not match the Official Sandbox authorization');
  }
}

function verifyHold(intent: Stripe.PaymentIntent, scope: OfficialSandboxAuthorization, nowMs: number): VerifiedAuthorization {
  const charge = intent.latest_charge;
  if (intent.status !== 'requires_capture' || intent.amount_capturable !== scope.amountCents
    || intent.amount_received !== 0 || !charge || typeof charge === 'string'
    || charge.livemode !== false || objectId(charge.payment_intent) !== intent.id
    || charge.currency !== 'usd' || charge.amount !== scope.amountCents || charge.captured !== false
    || charge.amount_captured !== 0 || charge.status !== 'succeeded' || charge.paid !== true
    || charge.refunded !== false || charge.amount_refunded !== 0 || charge.disputed !== false
    || charge.transfer || charge.transfer_data || charge.on_behalf_of || charge.application_fee_amount != null
    || charge.application_fee || charge.payment_method_details?.type !== 'card') {
    throw new Error('Official Sandbox card authorization was not verified');
  }
  const captureBefore = charge.payment_method_details.card?.capture_before;
  if (!captureBefore || !Number.isSafeInteger(captureBefore)
    || captureBefore * 1000 < scope.closeAtMs + CAPTURE_BUFFER_MS || captureBefore * 1000 <= nowMs) {
    throw new Error('Official Sandbox hold expires too soon');
  }
  return { intentId: intent.id, captureBeforeMs: captureBefore * 1000 };
}

function verifyCapture(intent: Stripe.PaymentIntent, scope: OfficialSandboxAuthorization) {
  const charge = intent.latest_charge;
  if (intent.status !== 'succeeded' || intent.amount_capturable !== 0 || intent.amount_received !== scope.amountCents
    || !charge || typeof charge === 'string' || charge.livemode !== false || charge.currency !== 'usd'
    || objectId(charge.payment_intent) !== intent.id || charge.amount !== scope.amountCents
    || charge.amount_captured !== scope.amountCents || charge.captured !== true || charge.paid !== true
    || charge.status !== 'succeeded' || charge.refunded !== false || charge.amount_refunded !== 0
    || charge.disputed !== false || charge.transfer || charge.transfer_data || charge.on_behalf_of
    || charge.application_fee_amount != null || charge.application_fee) {
    throw new Error('Official Sandbox capture could not be verified');
  }
  return { intentId: intent.id, amountCents: intent.amount_received };
}

// No default Stripe client or runtime entry point. An isolated trusted caller
// must inject the provider, and persist/reuse the immutable scope and attempt ID.
// Exclusively serialize capture vs cancellation outside this boundary (e.g. DB claim).
export function officialAuctionSandboxStripe(
  env: Env,
  makeProvider: (sandboxKey: string) => Provider,
  now: () => number = Date.now,
) {
  const { key, account } = config(env);

  async function provider() {
    try {
      const stripe = makeProvider(key);
      if ((await stripe.accounts.retrieve(null))?.id === account &&
          (await stripe.balance.retrieve())?.livemode === false) return stripe;
    } catch {/* Do not disclose provider error details to the operator. */}
    throw new Error('Wrong Official Auction Sandbox account or mode.');
  }
  async function retrieve(stripe: Provider, scope: OfficialSandboxAuthorization, intentId: string) {
    const intent = await stripe.paymentIntents.retrieve(intentId, expandCharge);
    verifyIntent(intent, scope, intentId);
    return intent;
  }

  return {
    async authorize(scope: OfficialSandboxAuthorization): Promise<VerifiedAuthorization> {
      validate(scope);
      const timestamp = now();
      if (timestamp >= scope.closeAtMs || timestamp - scope.firstAttemptAtMs >= MAX_AUTH_REPLAY_MS
        || scope.firstAttemptAtMs > timestamp + CLOCK_SKEW_MS) {
        throw new Error('Official Sandbox authorization is outside its safe window');
      }
      const stripe = await provider();
      const pm = await stripe.paymentMethods.retrieve(scope.paymentMethodId);
      if (pm.id !== scope.paymentMethodId || pm.livemode !== false || pm.type !== 'card' || objectId(pm.customer) !== scope.customerId) {
        throw new Error('Card is not attached to the Official Sandbox customer');
      }
      if (now() >= scope.closeAtMs) throw new Error('Official Sandbox auction has closed');
      const intent = await stripe.paymentIntents.create({
        amount: scope.amountCents, currency: 'usd', capture_method: 'manual',
        customer: scope.customerId, payment_method: scope.paymentMethodId, allowed_payment_method_types: ['card'],
        confirm: true, off_session: true, error_on_requires_action: true,
        metadata: metadata(scope), ...expandCharge,
      }, { idempotencyKey: keyFor(scope, 'authorize') });
      verifyIntent(intent, scope);
      try {
        const verifiedAt=now();
        if(verifiedAt>=scope.closeAtMs)throw new Error('Official Sandbox hold completed after close');
        return verifyHold(intent, scope, verifiedAt);
      }
      catch (error) { throw new OfficialSandboxUnverifiedHold(intent.id, error); }
    },
    async capture(scope: OfficialSandboxAuthorization, intentId: string) {
      validate(scope);
      if (!id('pi', intentId) || now() < scope.closeAtMs) throw new Error('Official Sandbox capture cannot run before close');
      const stripe = await provider();
      const existing = await retrieve(stripe, scope, intentId);
      if (existing.status === 'succeeded') return verifyCapture(existing, scope);
      verifyHold(existing, scope, now());
      const captured = await stripe.paymentIntents.capture(intentId, {
        // Stripe defaults to a final capture. Do not request a multicapture option.
        amount_to_capture: scope.amountCents, ...expandCharge,
      }, { idempotencyKey: keyFor(scope, 'capture') });
      verifyIntent(captured, scope, intentId);
      return verifyCapture(captured, scope);
    },
    async inspect(scope:OfficialSandboxAuthorization,intentId:string){
      validate(scope);
      if(!id('pi',intentId))throw new Error('Invalid Official Sandbox PaymentIntent reference');
      const stripe=await provider();
      const existing=await retrieve(stripe,scope,intentId);
      if(existing.status==='succeeded')return {status:'succeeded' as const,...verifyCapture(existing,scope)};
      if(existing.status==='requires_capture')return {status:'requires_capture' as const,...verifyHold(existing,scope,now())};
      if(existing.status==='canceled'&&existing.amount_received===0&&existing.amount_capturable===0)
        return {status:'canceled' as const,intentId};
      throw new Error('Sandbox PaymentIntent is not settled or authorized');
    },
    async cancel(scope: OfficialSandboxAuthorization, intentId: string) {
      validate(scope);
      if (!id('pi', intentId)) throw new Error('Invalid Official Sandbox PaymentIntent reference');
      const stripe = await provider();
      const existing = await retrieve(stripe, scope, intentId);
      if (existing.status === 'canceled' && existing.amount_received === 0 && existing.amount_capturable === 0) return { intentId };
      if (existing.amount_received !== 0 || !['requires_capture', 'requires_payment_method', 'requires_confirmation', 'requires_action'].includes(existing.status)) {
        throw new Error('Official Sandbox authorization cannot be canceled safely');
      }
      const canceled = await stripe.paymentIntents.cancel(intentId, {}, { idempotencyKey: keyFor(scope, 'cancel') });
      verifyIntent(canceled, scope, intentId);
      if (canceled.status !== 'canceled' || canceled.amount_received !== 0 || canceled.amount_capturable !== 0) {
        throw new Error('Official Sandbox cancellation could not be verified');
      }
      return { intentId };
    },
  };
}
