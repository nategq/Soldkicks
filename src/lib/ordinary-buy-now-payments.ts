import {createHash, timingSafeEqual} from 'node:crypto';
import type Stripe from 'stripe';
import type {OrdinaryBetaShipTo} from './ordinary-beta-shipping';

// Protocol only. An ordinary order must be reserved and pinned by a durable,
// server-owned store before any caller invokes these helpers.
type Order = Readonly<{id:string; sellerId:string; destination:string; totalCents:number; merchandiseCents:number; livemode:boolean}>;
type DirectAccount = Awaited<ReturnType<Stripe['v2']['core']['accounts']['retrieve']>>;
export const ordinaryDirectFlow='ordinary-buy-now-direct-v1';
export const ordinaryAccountIncludes=['identity','defaults','configuration.merchant','requirements'] as const;
export const ordinaryFeeCents=(amount:number)=>Math.floor((amount*7+50)/100);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const accountId = /^acct_[A-Za-z0-9]+$/;
const idOf = (value:string|{id:string}|null|undefined) => typeof value==='string'?value:value?.id;
const flow = ordinaryDirectFlow;

function economics(order:Order) {
  if(!uuid.test(order.id)||!uuid.test(order.sellerId)||!accountId.test(order.destination)||
    typeof order.livemode!=='boolean'||!Number.isSafeInteger(order.totalCents)||
    !Number.isSafeInteger(order.merchandiseCents)||order.merchandiseCents<50||
    order.totalCents<order.merchandiseCents||order.totalCents>99_999_999)throw new Error('Invalid ordinary order');
  const feeCents=ordinaryFeeCents(order.merchandiseCents);
  // Launch scope: one pair with shipping included in the price. Don't
  // accidentally transfer sales tax or unspecified shipping to the seller.
  if(order.totalCents!==order.merchandiseCents)throw new Error('Additional charges are outside the ordinary release scope');
  return {feeCents};
}

export function expressEnrollmentParams(sellerId:string,email:string):Parameters<Stripe['v2']['core']['accounts']['create']>[0] {
  if(!uuid.test(sellerId)||!email)throw new Error('Invalid seller identity');
  return {dashboard:'express',contact_email:email,identity:{country:'us'},
    defaults:{responsibilities:{fees_collector:'stripe',losses_collector:'stripe'}},
    configuration:{merchant:{capabilities:{card_payments:{requested:true}}}},
    include:[...ordinaryAccountIncludes],
    metadata:{soldkicks_flow:flow,soldkicks_seller_id:sellerId}};
}
export function matchesOrdinarySeller(account:DirectAccount,sellerId:string,livemode:boolean) {
  return uuid.test(sellerId)&&accountId.test(account.id)&&account.object==='v2.core.account'&&
    account.livemode===livemode&&!account.closed&&account.identity?.country?.toLowerCase()==='us'&&
    account.dashboard==='express'&&account.applied_configurations.includes('merchant')&&
    account.defaults?.responsibilities?.fees_collector==='stripe'&&
    account.defaults?.responsibilities?.losses_collector==='stripe'&&
    account.metadata?.soldkicks_flow===flow&&account.metadata?.soldkicks_seller_id===sellerId;
}
export function ordinarySellerReady(account:DirectAccount,sellerId:string,livemode:boolean) {
  const capabilities=account.configuration?.merchant?.capabilities;
  return matchesOrdinarySeller(account,sellerId,livemode)&&
    capabilities?.card_payments?.status==='active'&&capabilities.stripe_balance?.payouts?.status==='active'&&
    Boolean(account.requirements)&&!account.requirements?.entries?.some(entry=>
      entry.minimum_deadline?.status==='currently_due'||entry.minimum_deadline?.status==='past_due');
}

export function ordinaryCheckoutParams(order:Order, title:string, origin:string, shipping:OrdinaryBetaShipTo):Stripe.Checkout.SessionCreateParams {
  const {feeCents}=economics(order);
  const url=new URL(origin);
  if(url.origin!==origin||url.protocol!=='https:'||url.username||url.password)throw new Error('Invalid ordinary checkout origin');
  const metadata={soldkicks_flow:flow,soldkicks_order_id:order.id,soldkicks_seller:order.sellerId,soldkicks_destination:order.destination};
  return {mode:'payment',allowed_payment_method_types:['card'],currency:'usd',
    line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:order.totalCents,product_data:{name:title}}}],
    client_reference_id:order.id,metadata,
    // Caller must use the seller's Stripe-Account context. No transfer or platform charge.
    // The app owns the reviewed ship-to. Do not collect a different one in Checkout.
    payment_intent_data:{application_fee_amount:feeCents,metadata,shipping},
    success_url:origin+'/orders/ordinary',cancel_url:origin+'/orders/ordinary'};
}

function paymentMetadata(matches:Stripe.Metadata|null,order:Order) {
  return matches?.soldkicks_flow===flow&&matches.soldkicks_order_id===order.id&&
    matches.soldkicks_seller===order.sellerId&&matches.soldkicks_destination===order.destination;
}

// Call on the platform endpoint only after Stripe verifies the raw signature.
// Retrieve the exact session bound by the store, never a submitted session ID.
export function assertOrdinaryPaidSession(order:Order, sessionId:string, event:Stripe.Event, session:Stripe.Checkout.Session) {
  economics(order);
  if(event.type!=='checkout.session.completed'||event.account!==order.destination||event.livemode!==order.livemode||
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

export function assertOrdinaryDirectIntent(order:Order,intent:Stripe.PaymentIntent,intentId:string) {
  const {feeCents}=economics(order);
  const chargeId=idOf(intent.latest_charge);
  if(intent.id!==intentId||intent.livemode!==order.livemode||intent.status!=='succeeded'||
    !/^ch_[a-zA-Z0-9]+$/.test(chargeId??'')||intent.amount_received!==order.totalCents||
    intent.currency!=='usd'||intent.application_fee_amount!==feeCents||intent.transfer_data||
    intent.on_behalf_of||!paymentMetadata(intent.metadata,order))throw new Error('Unexpected direct payment');
  return chargeId!;
}
