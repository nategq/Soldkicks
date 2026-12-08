// Dormant, dependency-injected candidate. No route, scheduler, live flag, or Stripe SDK.
import {createHash} from 'node:crypto';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const stripeId=(x,prefix)=>typeof x==='string'&&new RegExp('^'+prefix+'_[A-Za-z0-9]+$').test(x);
const claimStates=new Set(['reserved','charging']);
const preservedStates=new Set(['requires_action','processing','requires_capture','requires_payment_method']);
const cents=x=>Number.isInteger(x)&&x>=50&&x<=99_999_999;
const fee=x=>Math.floor((x*7+50)/100);
const idem=(lane,c)=>'soldkicks-auction-v1-'+lane+'-'+createHash('sha256')
  .update([c.roundId,c.claimKey,c.sellerAccount,c.bidId,c.amountCents].join(':')).digest('hex');
const result=state=>({state});
const key=(x)=>typeof x==='string'&&uuid.test(x);

function exactClaim(c,roundId,claimKey){
  return c?.roundId===roundId&&c?.claimKey===claimKey&&key(roundId)&&key(claimKey)&&
    key(c.bidId)&&key(c.consentId)&&key(c.buyerId)&&key(c.sellerId)&&c.buyerId!==c.sellerId&&
    stripeId(c.sellerAccount,'acct')&&stripeId(c.customerId,'cus')&&stripeId(c.paymentMethodId,'pm')&&
    cents(c.amountCents)&&c.feeCents===fee(c.amountCents)&&
    (c.intentId===null||stripeId(c.intentId,'pi'));
}
const accountOptions=(c,lane)=>({stripeAccount:c.sellerAccount,...(lane?{idempotencyKey:idem(lane,c)}:{})});

const authError=e=>e?.code==='authentication_required'||e?.decline_code==='authentication_required';
const offeredMethod=e=>typeof e?.payment_method==='string'?e.payment_method:e?.payment_method?.id;
function confirmedAuthentication(t,c){
  return t.amount_received===0&&t.amount_capturable===0&&(
    t.status==='requires_action'&&t.payment_method===c.paymentMethodId||
    t.status==='requires_payment_method'&&authError(t.last_payment_error)&&
      (t.payment_method===c.paymentMethodId||t.payment_method===null&&offeredMethod(t.last_payment_error)===c.paymentMethodId)&&
      (!offeredMethod(t.last_payment_error)||offeredMethod(t.last_payment_error)===c.paymentMethodId)
  );
}

// A narrow issuer decline, not a network error, generic decline, or SCA.
export function isDefinitiveAuctionDecline(t,c){
  const e=t?.last_payment_error;
  const precise=['insufficient_funds','lost_card','stolen_card','expired_card'];
  return t?.status==='requires_payment_method'&&t.amount_received===0&&t.amount_capturable===0&&
    !t.next_action&&!authError(e)&&
    ((e?.code==='card_declined'&&precise.includes(e.decline_code))||e?.code==='expired_card')&&
    (t.payment_method===c.paymentMethodId||t.payment_method===null&&offeredMethod(e)===c.paymentMethodId)&&
    (!offeredMethod(e)||offeredMethod(e)===c.paymentMethodId);
}

// The authenticated provider transport must attest the account context independently from metadata.
function exactIntent(x,c,expected,expectedLivemode){
  const t=x?.intent;
  return x?.stripeAccount===c.sellerAccount&&stripeId(t?.id,'pi')&&(!expected||t.id===expected)&&
    t.livemode===expectedLivemode&&t.amount===c.amountCents&&t.currency==='usd'&&
    t.application_fee_amount===c.feeCents&&t.capture_method==='automatic'&& !t.transfer_data&&
    !t.on_behalf_of&&
    t.customer===c.customerId&&(t.payment_method===c.paymentMethodId||confirmedAuthentication(t,c)||isDefinitiveAuctionDecline(t,c))&&
    t.metadata?.soldkicks_auction_round===c.roundId&&t.metadata?.soldkicks_auction_claim===c.claimKey;
}

function providerDecision(x,c,intentId,expectedLivemode){
  if(!exactIntent(x,c,intentId,expectedLivemode))return 'review';
  const t=x.intent;
  if(t.status==='succeeded')return t.amount_received===c.amountCents&&t.amount_capturable===0
    ?'await_signed_terminal':'review';
  if(t.status==='canceled')return t.amount_received===0&&t.amount_capturable===0
    ?'await_signed_terminal':'review';
  if(confirmedAuthentication(t,c))return 'buyer_authentication_pending';
  if(isDefinitiveAuctionDecline(t,c))return 'definitive_decline_pending_cancel';
  if(preservedStates.has(t.status))return t.status==='requires_action'?'review':'provider_pending';
  if(t.status==='requires_confirmation'&&t.amount_received===0&&t.amount_capturable===0)return 'may_confirm';
  return 'review';
}

async function finishDecision(state,c,intentId,provider,expectedLivemode){
  if(state!=='definitive_decline_pending_cancel')return result(state);
  if(typeof provider.cancelDefinitiveDecline!=='function')return result('provider_pending');
  // Do not settle or release from this return value. The cancellation only
  // requests the original Intent be closed; its signed event is authoritative.
  const response=await provider.cancelDefinitiveDecline(intentId,c,accountOptions(c,'decline-cancel'));
  const observed=providerDecision(response,c,intentId,expectedLivemode);
  return result(observed==='definitive_decline_pending_cancel'?'provider_pending':observed==='may_confirm'?'review':observed);
}

// The store must obtain the winner from the production private claim and join the exact immutable
// consent/card binding server-side; claimKey is a locator, never authority on its own.
// openProviderAttempt must atomically fence the lane and bind exact idempotency key, before any
// call. It denies expired or ambiguous attempts outside a conservative provider replay window.
export async function processDueAuctionRound(roundId,{store,provider,expectedLivemode=true}){
  if(typeof expectedLivemode!=='boolean'||!key(roundId))return result('invalid_round');
  try{
    const acquired=await store.acquireDueRound(roundId);
    if(!['claimed','existing_claim'].includes(acquired?.outcome))
      return result(['not_due','no_bid','unavailable'].includes(acquired?.outcome)?acquired.outcome:'review');
    if(acquired.roundId!==roundId||!key(acquired.claimKey))return result('review');
    const c=await store.readFrozenClaim(roundId,acquired.claimKey);
    if(!exactClaim(c,roundId,acquired.claimKey))return result('review');
    if(!claimStates.has(c.state))return result('no_work');
    let intentId=c.intentId;
    if(!intentId){
      const options=accountOptions(c,'create');
      if(await store.openProviderAttempt(c,'create',options.idempotencyKey)!==true)return result('review');
      const created=await provider.createIntent({
        amount:c.amountCents,currency:'usd',customer:c.customerId,payment_method:c.paymentMethodId,
        application_fee_amount:c.feeCents,capture_method:'automatic',confirm:false,
        payment_method_types:['card'],
        metadata:{soldkicks_auction_round:c.roundId,soldkicks_auction_claim:c.claimKey}
      },options);
      if(providerDecision(created,c,null,expectedLivemode)!=='may_confirm')return result('review');
      intentId=created.intent.id;
      // CAS must persist this exact provider ID even when multiple delivery attempts overlap.
      if(await store.bindIntent(c,intentId)!==true)return result('review');
    }
    // A repeat always reads the bound intent first. Never substitute a different intent or card.
    const observed=await provider.retrieveIntent(intentId,accountOptions(c));
    const decision=providerDecision(observed,c,intentId,expectedLivemode);
    if(decision!=='may_confirm')return await finishDecision(decision,c,intentId,provider,expectedLivemode);
    const options=accountOptions(c,'confirm');
    if(await store.openProviderAttempt({...c,intentId},'confirm',options.idempotencyKey)!==true)
      return result('review');
    let confirmed;
    try{confirmed=await provider.confirmIntent(intentId,{off_session:true},options);}
    catch(error){
      // An exception's bundled PaymentIntent is not authoritative. Recover only
      // via a fresh seller-scoped read; never confirm from this catch block.
      if(!authError(error)&&!authError(error?.raw)&&
        !['card_declined','expired_card'].includes(error?.code??error?.raw?.code))throw error;
      const readback=await provider.retrieveIntent(intentId,accountOptions(c));
      const recovered=providerDecision(readback,c,intentId,expectedLivemode);
      return await finishDecision(recovered==='may_confirm'?'provider_or_store_pending':recovered,c,intentId,provider,expectedLivemode);
    }
    const state=providerDecision(confirmed,c,intentId,expectedLivemode);
    return await finishDecision(state==='may_confirm'?'provider_pending':state,c,intentId,provider,expectedLivemode);
  }catch{
    // Timeout, unknown outcome and declines all preserve the claim; no fallback buyer or relist.
    return result('provider_or_store_pending');
  }
}

// Read back immutable claims for terminal deliveries too; the transaction, not this runner,
// owns applied/duplicate results and may reject conflicting terminal evidence.
// Only a server-verified signed event may advance the terminal ledger. verifySignedEvent must
// validate signature, connected-account provenance and replay identity; it must fetch the exact
// current PaymentIntent and, when present, validate latest successful/uncaptured Charge evidence.
export async function reconcileAuctionTerminal(rawSignedEvent,{store,verifySignedEvent,expectedLivemode=true}){
  try{
    if(typeof expectedLivemode!=='boolean')return result('review');
    const e=await verifySignedEvent(rawSignedEvent);
    if(!key(e?.roundId)||!key(e?.claimKey)||!stripeId(e?.eventId,'evt'))return result('review');
    const c=await store.readFrozenClaim(e.roundId,e.claimKey);
    if(!exactClaim(c,e.roundId,e.claimKey)||!c.intentId)return result('review');
    const t=e.provider?.intent;
    const charge=e.charge;
    const exactCharge=stripeId(t?.latest_charge,'ch')&&charge?.id===t.latest_charge&&
      charge.payment_intent===c.intentId&&charge.livemode===expectedLivemode&&charge.currency==='usd';
    // Stripe may clear the canceled Intent's method. Only the freshly
    // verified, exact uncaptured Charge can supply that same missing binding.
    const evidence=e.type==='payment_intent.canceled'&&t?.status==='canceled'&&t.payment_method===null&&
      exactCharge&&charge.payment_method===c.paymentMethodId&&charge.captured===false&&charge.amount_captured===0
      ?{...e.provider,intent:{...t,payment_method:c.paymentMethodId}}:e.provider;
    if(providerDecision(evidence,c,c.intentId,expectedLivemode)!=='await_signed_terminal')return result('review');
    const paid=e.type==='payment_intent.succeeded'&&t.status==='succeeded'&&exactCharge&&
      charge.captured===true&&charge.paid===true&&charge.status==='succeeded'&&
      charge.amount_captured===c.amountCents;
    const canceled=e.type==='payment_intent.canceled'&&t.status==='canceled'&&
      ((exactCharge&&charge.captured===false&&charge.amount_captured===0)||
       (e.chargeAbsent===true&&t.latest_charge===null&&!charge));
    if(!paid&&!canceled)return result('review');
    // One transaction must dedupe event/intent/round and write either paid order+outbox or
    // one untouched room/listing relist, never both. Its result is the only terminal success.
    const outcome=await store.commitVerifiedTerminal({claim:c,eventId:e.eventId,intentId:c.intentId,
      action:paid?'paid_order':'zero_capture_relist'});
    if(paid&&outcome==='quarantined')return result('quarantined');
    return result(['applied','duplicate'].includes(outcome)?outcome:'review');
  }catch{
    return result('provider_or_store_pending');
  }
}
