import Stripe from 'stripe';
import {admin,origin,RequestError} from '@/lib/server';
import {storefrontHref} from '@/lib/storefront';
import {stripeHostedTestCheckoutUrl} from '@/lib/storefront-preview-policy';
import {storefrontCheckoutMinRemainingMs,storefrontIntentMetadata,storefrontPaymentPhase,storefrontPreviewKey,storefrontRecoveryPurpose,storefrontRecoveryWindowMs,storefrontSetupMetadata} from './storefront-settlement-policy';

export {storefrontSetupMetadata} from './storefront-settlement-policy';
export const storefrontSettlementEnabled=()=>storefrontPreviewKey(process.env)!==null;

type State='pending'|'processing'|'recovery_open'|'paid'|'expired';
type Attempt={
  id:string;listing_id:string;buyer_id:string;ordinal:1|2;amount_cents:number;
  stripe_customer_id:string;stripe_payment_method_id:string;
  state:State;stripe_intent_id:string|null;stripe_intent_canceled_at:string|null;
  recovery_session_id:string|null;recovery_until:string|null;paid_intent_id:string|null;
  lease_token:string|null;created_at:string;
};
type Profile={id:string;stripe_customer_id:string|null};
type Listing={id:string;moderated_at:string|null;seller_id:string;storefront_starts_at:string|null;ends_at:string|null;high_bidder_id:string|null;high_bid_cents:number|null};
type Patch=Partial<Pick<Attempt,'state'|'stripe_intent_id'|'stripe_intent_canceled_at'|'recovery_session_id'|'recovery_until'|'paid_intent_id'>>;
type StorefrontStatus={
  state:'unavailable'|State;
  isWinner:boolean;isSeller:boolean;amountCents:number|null;recoveryUntil:string|null;
  canRecover:boolean;canOfferSecondChance:boolean;canRelist:boolean;secondChance:boolean;
};

const stripeId=(value:string|{id:string}|null|undefined)=>typeof value==='string'?value:value?.id;
const nowIso=()=>new Date().toISOString();
const plusMs=(ms:number)=>new Date(Date.now()+ms).toISOString();
const database=()=>admin();
const needPreview=()=>{
  const key=storefrontPreviewKey(process.env);
  if(!key)throw new RequestError('Storefront test checkout is not enabled',409);
  return new Stripe(key,{timeout:5000,maxNetworkRetries:0});
};
const fail=(error:{code:string;message:string}|null)=>{
  if(error?.code==='P0001')throw new RequestError(error.message,409);
  if(error)throw error;
};

// Never trust a client-supplied PaymentMethod or a generic card setup. Verify
// the succeeded, listing-bound test SetupIntent and its attached customer/card.
export async function verifyStorefrontBidSetup(profile:Profile,listingId:string,setupIntentId:string){
  const billing=needPreview();
  if(!profile.stripe_customer_id||!/^seti_[A-Za-z0-9]+$/.test(setupIntentId))
    throw new RequestError('Complete storefront test card setup first',409);
  let setup:Stripe.SetupIntent;
  try{setup=await billing.setupIntents.retrieve(setupIntentId,{expand:['payment_method','customer']});}
  catch(error){
    if(error instanceof Stripe.errors.StripeInvalidRequestError && error.code==='resource_missing')
      throw new RequestError('Complete storefront test card setup first',409);
    throw error;
  }
  const customer=setup.customer;
  const method=setup.payment_method;
  const wanted=storefrontSetupMetadata(profile.id,listingId);
  if(setup.livemode!==false||setup.id!==setupIntentId||setup.status!=='succeeded'||setup.usage!=='off_session'||
    !Object.entries(wanted).every(([key,value])=>setup.metadata?.[key]===value)||
    !customer||typeof customer==='string'||customer.deleted||customer.livemode!==false||
    customer.id!==profile.stripe_customer_id||customer.metadata.profile_id!==profile.id||
    !method||typeof method==='string'||method.livemode!==false||method.type!=='card'||stripeId(method.customer)!==customer.id)
    throw new RequestError('Complete storefront test card setup for this listing first',409);
  return {p_setup_intent:setup.id,p_customer:customer.id,p_payment_method:method.id};
}

async function listingFor(listingId:string){
  const result=await database().from('sneaker_listings')
    .select('id,seller_id,storefront_starts_at,ends_at,high_bidder_id,high_bid_cents,moderated_at').eq('id',listingId).maybeSingle<Listing>();
  fail(result.error);
  return result.data;
}

async function mayStartStorefrontPayment(listingId:string,buyerId:string){
  const result=await database().rpc('marketplace_listing_allows_new_trade',{p_listing:listingId,p_buyer:buyerId});
  fail(result.error);
  return result.data===true;
}

async function attemptsFor(listingId:string){
  const result=await database().from('storefront_preview_settlements').select('*').eq('listing_id',listingId)
    .order('ordinal',{ascending:false}).returns<Attempt[]>();
  fail(result.error);
  return result.data??[];
}

async function prepare(listingId:string,sellerId?:string){
  const result=await database().rpc('prepare_storefront_preview_settlement',{
    p_listing:listingId,p_second:sellerId!==undefined,p_seller:sellerId??null,
  });
  fail(result.error);
  const row=result.data as Attempt|null;
  return row?.id?row:null;
}

async function record(attempt:Attempt,fields:Patch):Promise<Attempt>{
  const result=await database().from('storefront_preview_settlements')
    .update({...fields,updated_at:nowIso()}).eq('id',attempt.id).eq('lease_token',attempt.lease_token!)
    .gt('lease_until',nowIso()).select('*').maybeSingle<Attempt>();
  fail(result.error);
  if(!result.data)throw new Error('Storefront settlement lease lost');
  return result.data;
}

function verifyIntent(attempt:Attempt,intent:Stripe.PaymentIntent){
  const metadata=storefrontIntentMetadata(attempt.id,attempt.listing_id);
  if(intent.livemode!==false||intent.currency!=='usd'||intent.amount!==attempt.amount_cents||
    stripeId(intent.customer)!==attempt.stripe_customer_id||intent.capture_method!=='automatic'||
    intent.transfer_data||intent.on_behalf_of||intent.application_fee_amount||
    !Object.entries(metadata).every(([key,value])=>intent.metadata[key]===value))
    throw new Error('Unexpected storefront test payment');
  return storefrontPaymentPhase(intent.status,intent.amount_received,attempt.amount_cents);
}

async function verifySession(attempt:Attempt,session:Stripe.Checkout.Session){
  const metadata=storefrontIntentMetadata(attempt.id,attempt.listing_id);
  if(session.livemode!==false||session.mode!=='payment'||session.currency!=='usd'||session.amount_total!==attempt.amount_cents||
    !session.id.startsWith('cs_test_')||session.client_reference_id!==attempt.id||stripeId(session.customer)!==attempt.stripe_customer_id||
    session.metadata?.purpose!==storefrontRecoveryPurpose||
    !Object.entries(metadata).every(([key,value])=>session.metadata?.[key]===value))
    throw new Error('Unexpected storefront test checkout');
}

async function reconcileHosted(billing:Stripe,attempt:Attempt){
  const end=Date.parse(attempt.recovery_until!);
  if(!Number.isFinite(end))throw new Error('Missing storefront recovery deadline');
  if(attempt.ordinal===1&&!attempt.stripe_intent_canceled_at)
    throw new Error('The original test charge has not been canceled');
  if(!attempt.recovery_session_id){
    if(Date.now()>=end)return record(attempt,{state:'expired'});
    // Stripe Checkout requires at least 30 minutes of validity on creation.
    // Normally this session is created on the first failure, not on button click.
    if(end-Date.now()<storefrontCheckoutMinRemainingMs)return attempt;
    const back=origin()+'/profile?view=purchases';
    const metadata=storefrontIntentMetadata(attempt.id,attempt.listing_id);
    if(!await mayStartStorefrontPayment(attempt.listing_id,attempt.buyer_id))return attempt;
    const created=await billing.checkout.sessions.create({
      mode:'payment',customer:attempt.stripe_customer_id,allowed_payment_method_types:['card'],
      expires_at:Math.floor(end/1000),client_reference_id:attempt.id,
      line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:attempt.amount_cents,
        product_data:{name:'SoldKicks storefront bid (test only)'}}}],
      metadata:{...metadata,purpose:storefrontRecoveryPurpose},
      payment_intent_data:{capture_method:'automatic',metadata:{...metadata,purpose:storefrontRecoveryPurpose}},
      success_url:back,cancel_url:back,
    },{idempotencyKey:'storefront-preview-checkout-'+attempt.id});
    await verifySession(attempt,created);
    if(created.expires_at*1000>end)throw new Error('Unexpected storefront recovery expiration');
    return record(attempt,{recovery_session_id:created.id});
  }
  let session=await billing.checkout.sessions.retrieve(attempt.recovery_session_id,{expand:['payment_intent']});
  if(session.id!==attempt.recovery_session_id)throw new Error('Storefront checkout ID mismatch');
  await verifySession(attempt,session);
  if(session.status==='open'&&Date.now()>=end){
    // Manually close stale links too; if completion wins, re-read the payment.
    try{await billing.checkout.sessions.expire(session.id,{},{
      idempotencyKey:'storefront-preview-expire-'+attempt.id,
    });}catch(error){
      if(!(error instanceof Stripe.errors.StripeInvalidRequestError))throw error;
    }
    session=await billing.checkout.sessions.retrieve(session.id,{expand:['payment_intent']});
    if(session.id!==attempt.recovery_session_id)throw new Error('Storefront checkout ID mismatch');
    await verifySession(attempt,session);
  }
  const intent=session.payment_intent;
  if(typeof intent==='string')throw new Error('Storefront recovery intent not expanded');
  if(intent){
    const phase=verifyIntent(attempt,intent);
    if(intent.metadata.purpose!==storefrontRecoveryPurpose)throw new Error('Unexpected recovery payment purpose');
    if(phase==='paid'&&session.status==='complete'&&session.payment_status==='paid')
      return record(attempt,{state:'paid',paid_intent_id:intent.id});
    if(phase==='unsafe')throw new Error('Unexpected storefront recovery amount received');
    if(phase!=='canceled')return attempt;
  }
  if(Date.now()>=end&&session.status==='expired'&&session.payment_status==='unpaid')
    return record(attempt,{state:'expired'});
  return attempt;
}

async function reconcileOriginal(billing:Stripe,attempt:Attempt){
  const metadata=storefrontIntentMetadata(attempt.id,attempt.listing_id);
  let intent:Stripe.PaymentIntent;
  if(!attempt.stripe_intent_id){
    // Create without confirming, bind to the ledger, then confirm exactly once.
    // A crash before binding can only leave an unconfirmed test intent.
    if(!await mayStartStorefrontPayment(attempt.listing_id,attempt.buyer_id))return attempt;
    intent=await billing.paymentIntents.create({
      amount:attempt.amount_cents,currency:'usd',customer:attempt.stripe_customer_id,
      capture_method:'automatic',allowed_payment_method_types:['card'],metadata,
    },{idempotencyKey:'storefront-preview-intent-'+attempt.id});
    if(verifyIntent(attempt,intent)!=='failed'||intent.last_payment_error)
      throw new Error('Unexpected unconfirmed storefront test payment state');
    attempt=await record(attempt,{stripe_intent_id:intent.id});
  }else{
    intent=await billing.paymentIntents.retrieve(attempt.stripe_intent_id);
    if(intent.id!==attempt.stripe_intent_id)throw new Error('Storefront payment ID mismatch');
  }
  let phase=verifyIntent(attempt,intent);
  const boundCard=stripeId(intent.payment_method);
  if(boundCard&&boundCard!==attempt.stripe_payment_method_id)
    throw new Error('Unexpected storefront test bid card');
  const recent=Date.now()-Date.parse(attempt.created_at)<storefrontRecoveryWindowMs;
  if((phase==='confirm'||intent.status==='requires_payment_method'&&!intent.last_payment_error)&&
    !attempt.recovery_until&&recent){
    if(!await mayStartStorefrontPayment(attempt.listing_id,attempt.buyer_id))return attempt;
    try{intent=await billing.paymentIntents.confirm(intent.id,{
      off_session:true,payment_method:attempt.stripe_payment_method_id,
    },{idempotencyKey:'storefront-preview-confirm-'+attempt.id});}
    catch(error){
      if(!(error instanceof Stripe.errors.StripeCardError)&&!(error instanceof Stripe.errors.StripeInvalidRequestError))throw error;
      intent=await billing.paymentIntents.retrieve(intent.id);
    }
    phase=verifyIntent(attempt,intent);
    if(intent.id!==attempt.stripe_intent_id)throw new Error('Storefront payment ID mismatch');
  }
  if(phase==='unsafe')throw new Error('Unexpected storefront test charge amount received');
  if(phase==='paid'){
    if(stripeId(intent.payment_method)!==attempt.stripe_payment_method_id)
      throw new Error('Unexpected storefront test bid card');
    return record(attempt,{state:'paid',paid_intent_id:intent.id});
  }
  if(phase==='wait'||phase==='confirm'&&!attempt.recovery_until&&recent)
    return record(attempt,{state:'processing'});

  if(!await mayStartStorefrontPayment(attempt.listing_id,attempt.buyer_id))return attempt;

  // In particular, an authentication-required intent is stopped before the
  // fallback link is created. Processing/succeeded payments never get a fallback.
  if(!attempt.recovery_until)attempt=await record(attempt,{recovery_until:plusMs(storefrontRecoveryWindowMs)});
  if(phase!=='canceled'){
    try{intent=await billing.paymentIntents.cancel(intent.id,{},{
      idempotencyKey:'storefront-preview-cancel-'+attempt.id,
    });}catch(error){
      if(!(error instanceof Stripe.errors.StripeInvalidRequestError))throw error;
      intent=await billing.paymentIntents.retrieve(intent.id);
    }
    phase=verifyIntent(attempt,intent);
    if(intent.id!==attempt.stripe_intent_id)throw new Error('Storefront payment ID mismatch');
  }
  if(phase==='paid'){
    if(stripeId(intent.payment_method)!==attempt.stripe_payment_method_id)
      throw new Error('Unexpected storefront test bid card');
    return record(attempt,{state:'paid',paid_intent_id:intent.id});
  }
  if(phase==='unsafe')throw new Error('Unexpected storefront test charge amount received');
  if(phase!=='canceled')return record(attempt,{state:'processing'});
  attempt=await record(attempt,{state:'recovery_open',stripe_intent_canceled_at:nowIso()});
  return reconcileHosted(billing,attempt);
}

// A moderation action never initiates or cancels a payment. A delayed
// provider receipt can still record an already-completed test transaction.
async function recordExistingModeratedReceipt(billing:Stripe,attempt:Attempt){
  if(attempt.recovery_session_id){
    const session=await billing.checkout.sessions.retrieve(attempt.recovery_session_id,{expand:['payment_intent']});
    if(session.id!==attempt.recovery_session_id)throw new Error('Storefront checkout ID mismatch');
    await verifySession(attempt,session);
    const intent=session.payment_intent;
    if(!intent||typeof intent==='string')return attempt;
    const phase=verifyIntent(attempt,intent);
    if(intent.metadata.purpose!==storefrontRecoveryPurpose||phase==='unsafe')throw new Error('Unexpected recovery payment');
    if(phase==='paid'&&session.status==='complete'&&session.payment_status==='paid')
      return record(attempt,{state:'paid',paid_intent_id:intent.id});
  }else if(attempt.stripe_intent_id){
    const intent=await billing.paymentIntents.retrieve(attempt.stripe_intent_id);
    if(intent.id!==attempt.stripe_intent_id)throw new Error('Storefront payment ID mismatch');
    const phase=verifyIntent(attempt,intent);
    if(phase==='unsafe')throw new Error('Unexpected storefront test charge amount received');
    if(phase==='paid'&&stripeId(intent.payment_method)===attempt.stripe_payment_method_id)
      return record(attempt,{state:'paid',paid_intent_id:intent.id});
  }
  return attempt;
}

async function advance(candidate:Attempt,reason:'worker'|'request'|'webhook'){
  if(candidate.state==='paid'||candidate.state==='expired')return candidate;
  const billing=needPreview();
  const lease=crypto.randomUUID();
  const result=await database().rpc('claim_storefront_preview_settlement',{p_attempt:candidate.id,p_lease:lease});
  fail(result.error);
  const attempt=result.data as Attempt|null;
  if(!attempt?.id)return candidate;
  let advanced:Attempt|null=null;
  try{
    advanced=!await mayStartStorefrontPayment(attempt.listing_id,attempt.buyer_id)?await recordExistingModeratedReceipt(billing,attempt):
      attempt.state==='recovery_open'?await reconcileHosted(billing,attempt):await reconcileOriginal(billing,attempt);
    return advanced;
  }finally{
    const delay=advanced?.state==='recovery_open'?5*60*1000:60*1000;
    const released=await database().from('storefront_preview_settlements')
      .update({lease_token:null,lease_until:null,updated_at:nowIso(),next_check_at:plusMs(delay)})
      .eq('id',attempt.id).eq('lease_token',lease);
    if(released.error&&reason==='worker')throw released.error;
  }
}

export async function runStorefrontSettlement(listingId?:string){
  needPreview();
  const due=listingId?{data:[{listing_id:listingId}],error:null}:
    await database().rpc('list_due_storefront_preview_settlements',{p_limit:8});
  fail(due.error);
  const results=await Promise.allSettled((due.data as {listing_id:string}[]|null??[]).map(async item=>{
    const first=await prepare(item.listing_id);
    if(!first)return;
    const [latest]=await attemptsFor(item.listing_id);
    if(latest)await advance(latest,'worker');
  }));
  return {checked:results.length,retries:results.filter(r=>r.status==='rejected').length};
}

export async function storefrontSettlementStatus(profileId:string,listingId:string):Promise<StorefrontStatus|null>{
  if(!storefrontSettlementEnabled())return null;
  const item=await listingFor(listingId);
  if(!item?.storefront_starts_at||item.moderated_at||!item.ends_at||Date.parse(item.ends_at)>Date.now())return null;
  const rows=await attemptsFor(listingId);
  const seller=item.seller_id===profileId;
  const own=rows.find(row=>row.buyer_id===profileId);
  if(!seller&&!own&&item.high_bidder_id!==profileId)return null;
  const current=seller?rows[0]:own;
  const first=rows.find(row=>row.ordinal===1);
  let state:StorefrontStatus['state']=current?.state??'unavailable';
  if(!current&&item.high_bidder_id&&item.high_bid_cents!==null&&Date.now()-Date.parse(item.ends_at)<storefrontRecoveryWindowMs){
    const consent=await database().from('bids').select('id,storefront_preview_bid_consents!inner(bid_id)')
      .eq('listing_id',listingId).eq('bidder_id',item.high_bidder_id).eq('amount_cents',item.high_bid_cents).limit(1);
    fail(consent.error);
    if(consent.data?.length)state='pending';
  }
  let canRelist=false,canOfferSecondChance=false;
  if(seller&&(state==='expired'||state==='unavailable')){
    const successor=await database().from('sneaker_listings').select('id')
      .eq('storefront_relisted_from',listingId).maybeSingle<{id:string}>();
    fail(successor.error);
    canRelist=!successor.data&&rows.every(row=>row.state==='expired');
    if(canRelist&&first?.state==='expired'&&first.stripe_intent_canceled_at&&rows.length===1){
      const next=await database().from('bids').select('id,consent:storefront_preview_bid_consents(bid_id)')
        .eq('listing_id',listingId).neq('bidder_id',first.buyer_id)
        .order('amount_cents',{ascending:false}).order('id',{ascending:false}).limit(1)
        .maybeSingle<{id:number;consent:{bid_id:number}|null}>();
      fail(next.error);
      canOfferSecondChance=!!next.data?.consent;
    }
  }
  return {
    state,isWinner:!seller,isSeller:seller,amountCents:current?.amount_cents??item.high_bid_cents,
    recoveryUntil:current?.recovery_until??null,
    canRecover:!seller&&state==='recovery_open'&&!!current?.recovery_session_id&&Date.parse(current.recovery_until??'')>Date.now(),
    canOfferSecondChance,canRelist,
    secondChance:current?.ordinal===2,
  };
}

type InboxRow={listing_id:string;ordinal:1|2;state:State;amount_cents:number;recovery_until:string|null;
  recovery_session_id:string|null;item:{brand:string;model_name:string;moderated_at:string|null;seller:{username:string}|null}|null};
export async function listStorefrontSettlementInbox(profileId:string){
  if(!storefrontSettlementEnabled())return [];
  const result=await database().from('storefront_preview_settlements')
    .select('listing_id,ordinal,state,amount_cents,recovery_until,recovery_session_id,item:sneaker_listings!storefront_preview_settlements_listing_id_fkey(brand,model_name,moderated_at,seller:marketplace_profiles!sneaker_listings_seller_id_fkey(username))')
    .eq('buyer_id',profileId).order('created_at',{ascending:false}).limit(24).returns<InboxRow[]>();
  fail(result.error);
  return (result.data??[]).flatMap(row=>row.item?.seller?[{
    listingId:row.listing_id,
    title:row.item.brand+' '+row.item.model_name,
    href:storefrontHref(row.item.seller.username)+'?listing='+encodeURIComponent(row.listing_id),
    state:row.state,amountCents:row.amount_cents,recoveryUntil:row.recovery_until,
    canRecover:!row.item.moderated_at&&row.state==='recovery_open'&&!!row.recovery_session_id&&Date.parse(row.recovery_until??'')>Date.now(),
    secondChance:row.ordinal===2,
  }]:[]);
}

export async function storefrontWinnerRecovery(profileId:string,listingId:string){
  if(!await mayStartStorefrontPayment(listingId,profileId))throw new RequestError('No open storefront test payment link',409);
  const billing=needPreview();
  const own=(await attemptsFor(listingId)).find(row=>row.buyer_id===profileId);
  if(!own||own.state!=='recovery_open'||Date.parse(own.recovery_until??'')<=Date.now())
    throw new RequestError('No open storefront test payment link',409);
  const updated=await advance(own,'request');
  if(updated.state!=='recovery_open'||!updated.recovery_session_id||Date.parse(updated.recovery_until??'')<=Date.now())
    throw new RequestError('Test payment link is not available',409);
  const session=await billing.checkout.sessions.retrieve(updated.recovery_session_id);
  if(session.id!==updated.recovery_session_id)throw new Error('Storefront checkout ID mismatch');
  await verifySession(updated,session);
  const url=stripeHostedTestCheckoutUrl(session.url);
  if(session.status!=='open'||session.payment_status!=='unpaid'||!url||!await mayStartStorefrontPayment(listingId,profileId))
    throw new RequestError('Test payment link is no longer open',409);
  return {url};
}

export async function offerStorefrontSecondChance(sellerId:string,listingId:string){
  needPreview();
  const attempt=await prepare(listingId,sellerId);
  if(!attempt)throw new RequestError('No eligible second bidder',409);
  // Only creates a buyer-owned hosted offer. Never confirms a runner-up card.
  await advance(attempt,'request');
  return storefrontSettlementStatus(sellerId,listingId);
}

async function reconcileBy(column:'stripe_intent_id'|'recovery_session_id',id:string){
  if(!storefrontSettlementEnabled())return false;
  const result=await database().from('storefront_preview_settlements').select('*').eq(column,id).maybeSingle<Attempt>();
  fail(result.error);
  if(!result.data)return false;
  await advance(result.data,'webhook');
  return true;
}
export const syncStorefrontIntent=(intentId:string)=>reconcileBy('stripe_intent_id',intentId);
export const syncStorefrontCheckout=(sessionId:string)=>reconcileBy('recovery_session_id',sessionId);
