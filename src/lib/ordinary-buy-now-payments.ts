import {createHash, timingSafeEqual} from 'node:crypto';
import type Stripe from 'stripe';

// Protocol only. An ordinary order must be reserved and pinned by a durable,
// server-owned store before any caller invokes these helpers.
type Order = Readonly<{id:string; sellerId:string; destination:string; totalCents:number; merchandiseCents:number; livemode:boolean}>;
type StripeRead = Pick<Stripe,'accounts'|'charges'|'paymentIntents'|'disputes'>;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const accountId = /^acct_[A-Za-z0-9]+$/;
const idOf = (value:string|{id:string}|null|undefined) => typeof value==='string'?value:value?.id;
const flow = 'ordinary-buy-now-separate-v1';

function economics(order:Order) {
  if(!uuid.test(order.id)||!uuid.test(order.sellerId)||!accountId.test(order.destination)||
    typeof order.livemode!=='boolean'||!Number.isSafeInteger(order.totalCents)||
    !Number.isSafeInteger(order.merchandiseCents)||order.merchandiseCents<50||
    order.totalCents<order.merchandiseCents||order.totalCents>99_999_999)throw new Error('Invalid ordinary order');
  const feeCents=Math.floor((order.merchandiseCents*7+50)/100);
  // Launch scope: one pair with shipping included in the price. Don't
  // accidentally transfer sales tax or unspecified shipping to the seller.
  if(order.totalCents!==order.merchandiseCents)throw new Error('Additional charges are outside the ordinary release scope');
  return {feeCents, netCents:order.merchandiseCents-feeCents, group:'sk_ord_'+order.id};
}

export function expressEnrollmentParams(sellerId:string):Stripe.AccountCreateParams {
  if(!uuid.test(sellerId))throw new Error('Invalid seller identity');
  return {type:'express',country:'US',capabilities:{transfers:{requested:true}},
    metadata:{soldkicks_flow:flow,soldkicks_seller_id:sellerId}};
}

export function matchesOrdinarySeller(account:Stripe.Account,sellerId:string) {
  return uuid.test(sellerId)&&accountId.test(account.id)&&account.country==='US'&&
    (account.controller?.stripe_dashboard?.type??account.type)==='express'&&
    account.metadata?.soldkicks_flow===flow&&account.metadata?.soldkicks_seller_id===sellerId;
}

export function ordinarySellerReady(account:Stripe.Account,sellerId:string) {
  return matchesOrdinarySeller(account,sellerId)&&account.details_submitted===true&&account.payouts_enabled===true&&
    account.capabilities?.transfers==='active'&&!!account.requirements&&!account.requirements.disabled_reason&&
    account.requirements.currently_due?.length===0&&account.requirements.past_due?.length===0;
}

export function ordinaryCheckoutParams(order:Order, title:string, origin:string):Stripe.Checkout.SessionCreateParams {
  const {group}=economics(order);
  const url=new URL(origin);
  if(url.origin!==origin||url.protocol!=='https:'||url.username||url.password)throw new Error('Invalid ordinary checkout origin');
  const metadata={soldkicks_flow:flow,soldkicks_order_id:order.id,soldkicks_seller:order.sellerId,soldkicks_destination:order.destination};
  return {mode:'payment',allowed_payment_method_types:['card'],currency:'usd',
    line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:order.totalCents,product_data:{name:title}}}],
    shipping_address_collection:{allowed_countries:['US']},client_reference_id:order.id,metadata,
    // No transfer_data, application_fee_amount, or on_behalf_of. This is a
    // platform charge, and SoldKicks retains its fee by transferring the net.
    payment_intent_data:{transfer_group:group,metadata},
    success_url:origin+'/profile?checkout=complete',cancel_url:origin+'/profile?checkout=cancelled'};
}

function paymentMetadata(matches:Stripe.Metadata|null,order:Order) {
  return matches?.soldkicks_flow===flow&&matches.soldkicks_order_id===order.id&&
    matches.soldkicks_seller===order.sellerId&&matches.soldkicks_destination===order.destination;
}

// Call on the platform endpoint only after Stripe verifies the raw signature.
// Retrieve the exact session bound by the store, never a submitted session ID.
export function assertOrdinaryPaidSession(order:Order, sessionId:string, event:Stripe.Event, session:Stripe.Checkout.Session) {
  economics(order);
  if(event.type!=='checkout.session.completed'||event.account||event.livemode!==order.livemode||
    event.data.object.id!==sessionId||session.id!==sessionId||
    !sessionId.startsWith(order.livemode?'cs_live_':'cs_test_')||session.livemode!==order.livemode||
    session.mode!=='payment'||session.status!=='complete'||session.payment_status!=='paid'||
    session.currency!=='usd'||session.amount_total!==order.totalCents||session.client_reference_id!==order.id||
    !paymentMetadata(session.metadata,order)||!/^pi_[A-Za-z0-9]+$/.test(idOf(session.payment_intent)??'')) {
    throw new Error('Ordinary Checkout payment does not match the reserved order');
  }
  return idOf(session.payment_intent)!;
}

type Shipment = Readonly<{token:string; trackingNumber:string; carrierCode:number; registeredAt:number; paidAt:number}>;
const pickupBrand: unique symbol = Symbol('signed carrier pickup');
type Pickup = Readonly<{[pickupBrand]:true; token:string; shippingFingerprint:string; occurredAt:number}>;
const sha = (value:string) => createHash('sha256').update(value).digest('hex');
const shipmentFingerprint = (s:Shipment) => sha(JSON.stringify([s.token,s.trackingNumber,s.carrierCode,s.registeredAt,s.paidAt]));
function record(value:unknown):Record<string,unknown>|undefined {
  return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined;
}
export function signedOrdinaryPickup(raw:Uint8Array, sign:string|null, key:string, shipment:Shipment, now=Date.now()):Pickup|null {
  if(!raw.length||raw.length>256*1024||!key||key.length>512||/\s/.test(key)||
    !sign||!/^\p{ASCII_Hex_Digit}{64}$/u.test(sign)||!/^skord_[a-z0-9]{32,64}$/.test(shipment.token)||
    !/^[a-z0-9]{4,80}$/i.test(shipment.trackingNumber)||!Number.isSafeInteger(shipment.carrierCode)||shipment.carrierCode<=0||
    ![now,shipment.paidAt,shipment.registeredAt].every(Number.isSafeInteger)||
    shipment.paidAt>shipment.registeredAt||shipment.registeredAt>now) return null;
  const digest=createHash('sha256').update(raw).update('/').update(key).digest();
  if(!timingSafeEqual(digest,Buffer.from(sign,'hex')))return null;
  try{
    const payload=record(JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(raw)));
    const data=record(payload?.data), info=record(data?.track_info), status=record(info?.latest_status), event=record(info?.latest_event);
    if(payload?.event!=='TRACKING_UPDATED'||data?.tag!==shipment.token||data.number!==shipment.trackingNumber||
      data.carrier!==shipment.carrierCode||status?.status!=='InTransit'||status.sub_status!=='InTransit_PickedUp'||
      event?.stage!=='InTransit'||event.sub_status!=='InTransit_PickedUp'||typeof event.time_utc!=='string'||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(event.time_utc))return null;
    const occurredAt=Date.parse(event.time_utc);
    if(!Number.isFinite(occurredAt)||new Date(occurredAt).toISOString().slice(0,19)!==event.time_utc.slice(0,19)||
      occurredAt<shipment.registeredAt||occurredAt>now||now-occurredAt>7*86400_000)return null;
    return {[pickupBrand]:true,token:shipment.token,shippingFingerprint:shipmentFingerprint(shipment),occurredAt};
  }catch{return null;}
}

// Read-only validation of a source charge and an authenticated pickup. Only
// a worker holding a durable order lock may take the returned transfer plan.
// This helper cannot write to Stripe, mark a payment paid, or change a payout.
export async function planOrdinaryTransfer(input:{
  order:Order;shipment:Shipment;pickup:Pickup|null;chargeId:string;intentId:string;
  platformId:string;stripe:StripeRead;now?:number;
}) {
  const {order,shipment,pickup,chargeId,intentId,platformId,stripe}=input;
  const now=input.now??Date.now();
  const {netCents,group}=economics(order);
  if(!pickup||pickup[pickupBrand]!==true||pickup.shippingFingerprint!==shipmentFingerprint(shipment)||
    pickup.occurredAt>now||now-pickup.occurredAt>7*86400_000||!/^ch_[A-Za-z0-9]+$/.test(chargeId)||
    !/^pi_[A-Za-z0-9]+$/.test(intentId)||!accountId.test(platformId)||platformId===order.destination) {
    throw new Error('Carrier acceptance or source charge not verified');
  }
  const platform=await stripe.accounts.retrieve(null);
  if(platform.id!==platformId)throw new Error('Wrong Stripe platform');
  const recipient=await stripe.accounts.retrieve(order.destination);
  if(recipient.id!==order.destination||!ordinarySellerReady(recipient,order.sellerId))throw new Error('Seller not eligible');
  const intent=await stripe.paymentIntents.retrieve(intentId);
  if(intent.id!==intentId||intent.livemode!==order.livemode||intent.status!=='succeeded'||intent.transfer_group!==group||
    intent.currency!=='usd'||intent.amount!==order.totalCents||intent.amount_received!==order.totalCents||
    intent.transfer_data||intent.application_fee_amount||intent.on_behalf_of||
    idOf(intent.latest_charge)!==chargeId||!paymentMetadata(intent.metadata,order))throw new Error('Wrong payment intent');
  const charge=await stripe.charges.retrieve(chargeId);
  if(charge.id!==chargeId||charge.livemode!==order.livemode||charge.status!=='succeeded'||!charge.paid||!charge.captured||
    charge.currency!=='usd'||charge.amount!==order.totalCents||charge.amount_captured!==order.totalCents||
    charge.refunded!==false||charge.disputed!==false||charge.amount_refunded!==0||charge.transfer_group!==group||
    charge.transfer||charge.source_transfer||charge.transfer_data||charge.on_behalf_of||charge.application_fee||
    charge.application_fee_amount||idOf(charge.payment_intent)!==intentId)throw new Error('Wrong or reversed Stripe charge');
  const disputes=await stripe.disputes.list({charge:chargeId,limit:1});
  if(disputes.data.length)throw new Error('Stripe charge disputed');
  return {params:{amount:netCents,currency:'usd',destination:order.destination,source_transaction:chargeId,
    transfer_group:group,metadata:{soldkicks_flow:flow,soldkicks_order_id:order.id}},
    idempotencyKey:group+'_seller'} satisfies {params:Stripe.TransferCreateParams;idempotencyKey:string};
}
