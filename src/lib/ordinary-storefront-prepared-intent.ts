import 'server-only';
import {ordinaryAuctionPreflight, ordinaryAuctionPreflightEnabled} from './ordinary-auction-preflight';
import {sameOrdinaryShipTo} from './ordinary-beta-shipping';
import {ordinaryStorefrontPreviewLocator} from './ordinary-storefront-preview-attestation';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const intentId = /^pi_[A-Za-z0-9]{4,120}$/;
const customerId = /^cus_[A-Za-z0-9]{4,120}$/;
const paymentMethodId = /^pm_[A-Za-z0-9]{4,120}$/;
type Transaction = Readonly<{
  query: (sql:string, args:unknown[])=>Promise<{rows:{value:unknown}[]}>;
}>;
type PreparedIntent = Readonly<{
  id:string; object:string; status:string; livemode:boolean; amount:number; amount_received:number;
  amount_capturable:number; currency:string; capture_method:string; application_fee_amount:number|null;
  customer:unknown; payment_method:unknown; latest_charge:unknown; transfer_data:unknown;
  on_behalf_of:unknown; shipping:unknown; metadata:Readonly<Record<string,string>>;
}>;
type Readback = (id:string, opts:Readonly<{stripeAccount:string}>)=>Promise<PreparedIntent|null>;
type LockedFacts = Readonly<{
  context:Parameters<typeof ordinaryAuctionPreflight>[1];
  authorization:Parameters<typeof ordinaryAuctionPreflight>[2];
  claimId:string; dispatchId:string; winningBidId:string; shippingPinId:string;
  providerIntentId:string; providerCustomerId:string; providerPaymentMethodId:string;
}>;

function ref(value:unknown) {
  return typeof value === 'string' ? value
    : value && typeof value === 'object' && 'id' in value ? value.id : null;
}

// Stripe can return empty phone/carrier/label fields even before shipment.
function matchesPinnedShipping(input:unknown,pinned:unknown) {
  if (!input || typeof input !== 'object' || !('name' in input) || !('address' in input)) return false;
  if (Object.entries(input).some(([key,value])=>!['name','address'].includes(key)
    && (!['carrier','phone','tracking_number'].includes(key) || value !== null))) return false;
  return sameOrdinaryShipTo({name:input.name,address:input.address},pinned);
}

function storefrontPreparedScope(env:NodeJS.ProcessEnv,facts:LockedFacts) {
  if (!ordinaryAuctionPreflightEnabled(env) || !/^rk_test_\w+$/.test(env.ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY??'') || ![
    facts.claimId,facts.dispatchId,facts.winningBidId,facts.shippingPinId,
  ].every(value=>uuid.test(value)) || !intentId.test(facts.providerIntentId)
    || !customerId.test(facts.providerCustomerId) || !paymentMethodId.test(facts.providerPaymentMethodId)) return null;
  const req = ordinaryAuctionPreflight(env,facts.context,facts.authorization);
  if (req?.lane !== 'ordinary_storefront' || req.roundId !== null || req.bidCents < 500 || req.bidCents > 1_000_000) return null;
  const metadata = {
    sk_lane:'ordinary_storefront_sandbox_v1',sk_listing:req.listingId,sk_claim:facts.claimId,
    sk_dispatch:facts.dispatchId,sk_winning_bid:facts.winningBidId,
    sk_buyer:req.buyerId,sk_ship_pin:facts.shippingPinId,
  };
  return {req,metadata};
}

function exactStorefrontIntent(intent:PreparedIntent|null,id:string,req:NonNullable<ReturnType<typeof ordinaryAuctionPreflight>>,
  facts:LockedFacts,metadata:Readonly<Record<string,string>>) {
  return intent !== null && intent.id === id && intent.object === 'payment_intent'
    && intent.livemode === false && intent.amount === req.bidCents && intent.application_fee_amount === req.applicationFeeCents
    && intent.currency === 'usd' && intent.capture_method === 'automatic'
    && intent.transfer_data === null && intent.on_behalf_of === null
    && ref(intent.customer) === facts.providerCustomerId && ref(intent.payment_method) === facts.providerPaymentMethodId
    && matchesPinnedShipping(intent.shipping,req.shipTo)
    && Object.entries(metadata).every(([key,value])=>intent.metadata?.[key] === value);
}

// The protected worker must source facts from the canonical listing and
// accepted winner's consent/card and inject a transport authenticated solely
// to the dedicated Stripe Sandbox. Never export as an HTTP endpoint. Readback
// must run outside the short binding transaction; the SQL function rechecks
// canonical locks, holds, and binding invariants before writing.
export async function verifyAndBindOrdinaryStorefrontPreparedIntent(
  env:NodeJS.ProcessEnv, facts:LockedFacts, retrieve:Readback, bindVia:(
    bind:(tx:Transaction)=>Promise<boolean>
  )=>Promise<boolean>,
) {
  const verification = storefrontPreparedScope(env,facts);
  if (!verification) return false;
  const {req,metadata} = verification;
  const intent = await retrieve(facts.providerIntentId,{stripeAccount:req.sellerAccountId});
  if (!intent || !exactStorefrontIntent(intent,facts.providerIntentId,req,facts,metadata)
    || intent.status !== 'requires_confirmation' || intent.amount_received !== 0
    || intent.amount_capturable !== 0 || intent.latest_charge !== null) return false;
  const args = [req.listingId,facts.claimId,facts.dispatchId,req.sellerAccountId,facts.winningBidId,req.buyerId,
    facts.shippingPinId,req.bidCents,req.applicationFeeCents,intent.id,false,intent.status,JSON.stringify(req.shipTo)];
  return bindVia(async tx=>{
    const result = await tx.query(
      'select soldkicks_ordinary_auction_review.bind_storefront_prepared_intent($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as value',
      args,
    );
    if (result.rows.length !== 1 || typeof result.rows[0].value !== 'boolean')
      throw new Error('Unexpected ordinary storefront prepared intent response');
    return result.rows[0].value;
  });
}


const eventId = /^evt_[A-Za-z0-9]{4,120}$/;
const chargeId = /^ch_[A-Za-z0-9]{4,120}$/;
type CaptureRecord = 'recorded'|'replay'|'recorded_for_review';
type ConstructStripeEvent = (raw:Buffer,signature:string,secret:string,tolerance:number)=>unknown;

function object(value:unknown):value is Record<string,unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Verify the unmodified request bytes through Stripe's SDK constructEvent.
// Confirming is deliberately not part of the event handler. No public route
// or DB role receives access from this adapter. Signed stale/held evidence
// can be recorded for investigation; no return value authorizes fulfillment.
export async function reconcileOrdinaryStorefrontCapturedIntent(
  env:NodeJS.ProcessEnv, facts:LockedFacts, raw:Buffer, signature:string,
  constructEvent:ConstructStripeEvent,
  transact:(record:(tx:Transaction)=>Promise<CaptureRecord|null>)=>Promise<CaptureRecord|null>,
) {
  const verification = storefrontPreparedScope(env,facts);
  const signingSecret = env.SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_EVENTS_SECRET;
  if (!verification || !signingSecret?.startsWith('whsec_') || !signature
    || raw.byteLength < 1 || raw.byteLength > 256 * 1024) return null;
  const {req,metadata} = verification;
  let event:unknown;
  try { event = constructEvent(raw,signature,signingSecret,300); }
  catch { return null; }

  if (!object(event) || typeof event.id !== 'string' || !eventId.test(event.id)
    || event.object !== 'event' || event.livemode !== false
    || event.type !== 'payment_intent.succeeded' || event.account !== req.sellerAccountId
    || !object(event.data) || !object(event.data.object)) return null;
  const intent = event.data.object as PreparedIntent;
  const charge = ref(intent.latest_charge);
  if (!exactStorefrontIntent(intent,facts.providerIntentId,req,facts,metadata)
    || intent.status !== 'succeeded' || intent.amount_received !== req.bidCents
    || intent.amount_capturable !== 0 || typeof charge !== 'string' || !chargeId.test(charge)) return null;

  const args = [req.listingId,facts.claimId,facts.dispatchId,facts.winningBidId,req.buyerId,facts.shippingPinId,
    req.sellerAccountId,req.bidCents,req.applicationFeeCents,intent.id,event.id,charge,JSON.stringify(req.shipTo)];
  return transact(async tx=>{
    const result = await tx.query(
      'select soldkicks_ordinary_auction_review.record_storefront_capture_evidence($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as value',
      args,
    );
    const value = result.rows[0]?.value;
    if (result.rows.length !== 1 || (value !== null && value !== 'recorded' && value !== 'replay' && value !== 'recorded_for_review'))
      throw new Error('Unexpected ordinary storefront capture evidence response');
    if (value === null || value === 'recorded_for_review') return value;
    const staged = await tx.query(
      'select soldkicks_ordinary_auction_review.stage_storefront_order($1,$2,$3,$4,$5) as value',
      [facts.claimId,req.listingId,event.id,intent.id,charge],
    );
    const orderSlot = staged.rows[0]?.value;
    if (staged.rows.length !== 1 || (orderSlot !== null && (typeof orderSlot !== 'string' || !uuid.test(orderSlot))))
      throw new Error('Unexpected ordinary storefront order staging response');
    return orderSlot === null ? 'recorded_for_review' : value;
  });
}

// Run only from the protected Sandbox order worker in a NEW transaction;
// never nest this after capture reconciliation's private scope lock. The
// worker receives ids from its private outbox, not an HTTP request body.
export function applyOrdinaryStorefrontSandboxOrder(
  env:NodeJS.ProcessEnv, listingId:string, claimId:string,
  transact:(apply:(tx:Transaction)=>Promise<string|null>)=>Promise<string|null>,
) {
  const preview = ordinaryStorefrontPreviewLocator(env);
  if (!preview || !ordinaryAuctionPreflightEnabled(env) || !/^rk_test_\w+$/.test(env.ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY??'')
    || env.SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ORDER_WRITER !== '1'
    || !uuid.test(listingId) || !uuid.test(claimId)) return Promise.resolve(null);
  return transact(async tx=>{
    const result = await tx.query(
      'select soldkicks_ordinary_auction_review.apply_storefront_sandbox_order($1,$2,$3,$4,$5) as value',
      [listingId,claimId,preview.origin,preview.deploymentId,preview.gitSha],
    );
    const orderId = result.rows[0]?.value;
    if (result.rows.length !== 1 || (orderId !== null && (typeof orderId !== 'string' || !uuid.test(orderId))))
      throw new Error('Unexpected ordinary storefront order writer response');
    return orderId;
  });
}

type TestConfirmation = (
  intentId:string, params:Readonly<{off_session:true}>,
  options:Readonly<{stripeAccount:string;idempotencyKey:string}>,
)=>Promise<PreparedIntent|null>;

// Protected worker only. The injected client must be constructed with the
// exact restricted Stripe Sandbox credential and directly scoped to the seller
// account per request. Webhooks never call this worker. Confirmation is not
// financial reconciliation; only its signed readback can stage fulfillment.
export async function confirmOrdinaryStorefrontPreparedSandboxIntent(
  env:NodeJS.ProcessEnv, facts:LockedFacts, retrieve:Readback, confirm:TestConfirmation,
  transact:(reserve:(tx:Transaction)=>Promise<string|null>)=>Promise<string|null>,
) {
  const preview=ordinaryStorefrontPreviewLocator(env);
  const verification=storefrontPreparedScope(env,facts);
  if (!preview || !verification || env.SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_CONFIRM !== '1') return null;
  const {req,metadata}=verification;
  const before=await retrieve(facts.providerIntentId,{stripeAccount:req.sellerAccountId});
  if (!before || !exactStorefrontIntent(before,facts.providerIntentId,req,facts,metadata)
    || before.status!=='requires_confirmation' || before.amount_received!==0
    || before.amount_capturable!==0 || before.latest_charge!==null) return null;
  const expected='sk-storefront-test-confirm-v1:'+facts.claimId;
  const key=await transact(async tx=>{
    const result=await tx.query(
      'select soldkicks_ordinary_auction_review.reserve_storefront_sandbox_confirmation($1,$2,$3,$4,$5,$6,$7,$8,$9) as value',
      [req.listingId,facts.claimId,facts.dispatchId,before.id,req.sellerAccountId,
        preview.origin,preview.deploymentId,preview.gitSha,JSON.stringify(req.shipTo)],
    );
    const value=result.rows[0]?.value;
    if (result.rows.length!==1 || (value!==null&&value!==expected))
      throw new Error('Unexpected ordinary storefront confirmation reservation response');
    return value;
  });
  if (key!==expected) return null;
  const after=await confirm(before.id,{off_session:true},{stripeAccount:req.sellerAccountId,idempotencyKey:key});
  if (!after || !exactStorefrontIntent(after,before.id,req,facts,metadata)) return null;
  // Other outcomes, including requires_action, are for a separate recovery
  // operator; this flow may not replace or repeatedly confirm a changed intent.
  if (after.status==='succeeded') return 'awaiting_signed_reconciliation' as const;
  if (after.status==='processing') return 'awaiting_provider' as const;
  return 'requires_review' as const;
}

// Hosted candidate should use this zero-identity entry point, never connect
// as the installer or invoke the lower-level writer. The short transaction
// adapter must use the dedicated order-only worker's connection.
export function runScopedOrdinaryStorefrontSandboxOrderWorker(
  env:NodeJS.ProcessEnv, transact:(apply:(tx:Transaction)=>Promise<string|null>)=>Promise<string|null>,
) {
  const preview=ordinaryStorefrontPreviewLocator(env);
  if (!preview || !ordinaryAuctionPreflightEnabled(env)
    || env.SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ORDER_WRITER!=='1') return Promise.resolve(null);
  return transact(async tx=>{
    const result=await tx.query(
      'select soldkicks_ordinary_auction_review.run_storefront_sandbox_order_worker($1,$2,$3) as value',
      [preview.origin,preview.deploymentId,preview.gitSha],
    );
    const orderId=result.rows[0]?.value;
    if (result.rows.length!==1 || (orderId!==null&&(typeof orderId!=='string'||!uuid.test(orderId))))
      throw new Error('Unexpected ordinary storefront scoped order worker response');
    return orderId;
  });
}
