import Stripe from 'stripe';
import {z} from 'zod';
import {admin,origin,RequestError,stripe} from '@/lib/server';
import {notifyOrder} from '@/lib/email';
import {intentLiveState,liveBidConsentVersion,liveBidSetupRequired,winnerChargeCreateParams,winnerChargeStripeAccount,type LivePaymentState} from '@/lib/live-auction-payment-policy';

export const auctionPayEnabled=()=>process.env.LIVE_AUCTION_AUTOPAY_ENABLED==='true';
export const stripeLiveMode=()=>process.env.STRIPE_MODE==='live';
export const liveBidShipping=z.object({
  name:z.string().trim().min(1).max(120),
  address:z.object({line1:z.string().trim().min(1).max(150),line2:z.string().trim().max(100).optional(),
    city:z.string().trim().min(1).max(100),state:z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
    postal_code:z.string().trim().regex(/^\d{5}(?:-\d{4})?$/),country:z.literal('US')}).strict(),
}).strict();

type Claim={order_id:string;amount_cents:number;fee_cents:number;stripe_account_id:string;
  buyer_customer:string;buyer_payment_method:string;shipping:{name:string;address:{line1:string;line2?:string;city:string;state:string;postal_code:string;country:string}};
  intent_id:string|null;state:LivePaymentState;claimed:boolean};
const stripeId=(value:string|{id:string}|null|undefined)=>typeof value==='string'?value:value?.id;

export async function startLiveCardSetup(profile:{id:string;stripe_customer_id:string|null},shipping:z.infer<typeof liveBidShipping>,roomId?:string){
  if(!auctionPayEnabled())throw new RequestError('Automatic live bid setup is not enabled',409);
  const billing=stripe(),client=admin(),mode=stripeLiveMode();
  let customer=profile.stripe_customer_id;
  if(customer){
    try{
      const current=await billing.customers.retrieve(customer);
      if(current.deleted||current.metadata.profile_id!==profile.id)throw new RequestError('Saved Stripe profile does not match',409);
    }catch(error){
      if(!(error instanceof Stripe.errors.StripeInvalidRequestError)||error.code!=='resource_missing')throw error;
      customer=null;
    }
  }
  if(!customer){
    const previous=profile.stripe_customer_id;
    customer=(await billing.customers.create({metadata:{profile_id:profile.id}},
      {idempotencyKey:'live-bid-customer-'+profile.id+'-'+(previous??'new')})).id;
    const update=client.from('marketplace_profiles').update({stripe_customer_id:customer,has_payment_method:false}).eq('id',profile.id);
    const stored=await (previous?update.eq('stripe_customer_id',previous):update.is('stripe_customer_id',null)).select('id').maybeSingle();
    if(stored.error)throw stored.error;
    if(!stored.data)throw new RequestError('Saved card setup changed. Try again.',409);
  }
  const consent=crypto.randomUUID();
  const back=origin()+(roomId?'/live/'+roomId:'/profile?view=settings');
  const session=await billing.checkout.sessions.create({
    mode:'setup', customer, currency:'usd', allowed_payment_method_types:['card'],
    metadata:{live_bid_consent_id:consent,terms:liveBidConsentVersion},
    setup_intent_data:{metadata:{live_bid_consent_id:consent,terms:liveBidConsentVersion}},
    success_url:back+(roomId?'?':'&')+'card=complete',cancel_url:back,
  });
  if(session.livemode!==mode||!session.url)throw new RequestError('Stripe card setup is unavailable',503);
  const saved=await client.from('live_bid_consents').upsert({
    buyer_id:profile.id,livemode:mode,consent_id:consent,customer_id:customer,
    setup_session_id:session.id,shipping,accepted_at:new Date().toISOString(),
  },{onConflict:'buyer_id,livemode'});
  if(saved.error)throw saved.error;
  return session.url;
}

export async function authorizedBidCard(profile:{id:string;stripe_customer_id:string|null}){
  const billing=stripe(),mode=stripeLiveMode();
  const draft=await admin().from('live_bid_consents').select('consent_id,customer_id,setup_session_id,shipping')
    .eq('buyer_id',profile.id).eq('livemode',mode).maybeSingle();
  if(draft.error)throw draft.error;
  if(!draft.data||draft.data.customer_id!==profile.stripe_customer_id)throw new RequestError(liveBidSetupRequired,409);
  const saved=draft.data;
  const session=await billing.checkout.sessions.retrieve(saved.setup_session_id,{expand:['setup_intent.payment_method']});
  const setup=session.setup_intent, pm=setup&&typeof setup==='object'?setup.payment_method:null;
  if(session.mode!=='setup'||session.status!=='complete'||session.livemode!==mode||stripeId(session.customer)!==saved.customer_id||
    session.metadata?.live_bid_consent_id!==saved.consent_id||session.metadata?.terms!==liveBidConsentVersion||
    !setup||typeof setup==='string'||setup.livemode!==mode||setup.status!=='succeeded'||setup.usage!=='off_session'||
    stripeId(setup.customer)!==saved.customer_id||!pm||typeof pm==='string'||pm.type!=='card'||stripeId(pm.customer)!==saved.customer_id)
    throw new RequestError(liveBidSetupRequired,409);
  return {p_consent:saved.consent_id,p_customer:saved.customer_id,p_method:pm.id,p_mode:mode,shipping:saved.shipping as Claim['shipping']};
}

const fastStripe={timeout:5000,maxNetworkRetries:0};
type Release={id:string;stripe_intent_id:string};

async function releaseHold(hold:Release,billing=stripe()){
  // The service-only ledger binds this ID before confirmation. Start with
  // cancellation rather than adding a Stripe lookup before the release.
  let intent:Stripe.PaymentIntent;
  try{
    intent=await billing.paymentIntents.cancel(hold.stripe_intent_id,{},
      {...fastStripe,idempotencyKey:'live-bid-hold-cancel-'+hold.id});
  }catch(error){
    if(!(error instanceof Stripe.errors.StripeInvalidRequestError))throw error;
    // An independent cancel or a previously settled order may win the race.
    intent=await billing.paymentIntents.retrieve(hold.stripe_intent_id,{},fastStripe);
  }
  if(intent.id!==hold.stripe_intent_id||intent.livemode!==stripeLiveMode()||
    intent.metadata.soldkicks_live_hold!==hold.id||intent.capture_method!=='manual')
    throw new Error('Unexpected bid authorization');
  if(intent.status!=='canceled'&&!(intent.status==='succeeded'&&intent.metadata.soldkicks_auto_order_id))
    throw new Error('Authorization still open');
  const saved=await admin().from('live_bid_holds').update({released_at:new Date().toISOString()})
    .eq('id',hold.id).eq('stripe_intent_id',intent.id).is('released_at',null);
  if(saved.error)throw saved.error;
}

export async function releaseUnusedLiveBidHolds(listingId?:string){
  const query=admin().rpc('list_releasable_live_bid_holds',{p_mode:stripeLiveMode(),p_listing:listingId??null});
  const {data,error}=await query;
  if(error)throw error;
  const result=await Promise.allSettled((data as Release[]).map(async hold=>{
    const claim=await admin().rpc('claim_releasable_live_bid_hold',{p_hold:hold.id,p_mode:stripeLiveMode()});
    if(claim.error)throw claim.error;
    if(claim.data===true)await releaseHold(hold);
  }));
  return {checked:result.length,retries:result.filter(item=>item.status==='rejected').length};
}

// Legacy drain only: no new bid holds are created (Phase 11 setup-only
// bidding), but any pre-conversion hold must still be canceled. This runs
// even when the bidding flag is off so turning bidding off mid-round can
// never strand a legacy authorization. A failed attempt leaves the hold
// open in the ledger for the independent retry worker.
export async function releaseNow(listingId:string){
  try{
    const result=await releaseUnusedLiveBidHolds(listingId);
    if(result.retries)console.warn('Live auction hold release will retry',{retries:result.retries});
  }catch{
    console.warn('Live auction hold release will be reconciled by the worker');
  }
}

// The release-candidate SQL (supabase/release-candidates/
// ordinary-live-autopay-setup-only.sql) is not applied to production and the
// DB controls default closed. Until it is applied, these RPCs do not exist:
// fail closed with the paused copy instead of falling back to any hold path.
const missingRpc=(error:{code?:string;message?:string}|null|undefined,name:string)=>
  Boolean(error&&(error.code==='PGRST202'||error.code==='42883'||
    (error.message??'').includes(name)));

// Free bidding: eligibility is the setup-only saved card + shipping proof
// above. No PaymentIntent is created and no hold is placed for a bid; the
// request UUID makes a lost-response retry return the original bid instead
// of bidding against oneself. Only the winner is charged, at settlement.
export async function placeEligibleLiveBid(
  buyer:{id:string;stripe_customer_id:string|null},listingId:string,roomId:string,
  roundStartedAt:string,amountCents:number,requestId:string,
){
  const card=await authorizedBidCard(buyer);
  const placed=await admin().rpc('place_eligible_live_bid',{
    p_user:buyer.id,p_room:roomId,p_listing:listingId,p_mode:card.p_mode,
    p_round:roundStartedAt,p_amount:amountCents,p_consent:card.p_consent,
    p_customer:card.p_customer,p_method:card.p_method,p_request:requestId,
  });
  if(missingRpc(placed.error,'place_eligible_live_bid'))
    throw new RequestError('This auction is temporarily paused',503);
  if(placed.error?.code==='P0001')throw new RequestError(placed.error.message,409);
  if(placed.error)throw placed.error;
  // Drain any legacy pre-conversion holds on this listing; a no-op once drained.
  await releaseNow(listingId);
  return placed.data;
}

export async function syncWinnerIntent(intent:Stripe.PaymentIntent, claim?:Claim):Promise<LivePaymentState>{
  const orderId=intent.metadata.soldkicks_auto_order_id??claim?.order_id;
  if(!orderId||!z.uuid().safeParse(orderId).success||intent.livemode!==stripeLiveMode()||intent.currency!=='usd')
    throw new Error('Unexpected auction payment');
  // Legacy pre-conversion winner intents are manual-capture holds whose
  // order metadata was only set at capture; they must still drain through
  // sync/restart. New winner intents are automatic-capture with the order
  // metadata present from creation.
  const legacyHold=intent.capture_method==='manual'&&Boolean(intent.metadata.soldkicks_live_hold);
  if(!legacyHold&&(intent.capture_method!=='automatic'||
      intent.metadata.soldkicks_auto_order_id!==orderId))
    throw new Error('Unexpected auction payment');
  if(claim){
    // Direct charge: intent lives on the seller account, carries the
    // cloned payment method and no platform customer; amount/fee/metadata
    // pinning plus retrieval under the seller header are the match proof.
    // Legacy manual-capture holds drain with their transfer_data intact.
    const directOk=legacyHold||!intent.transfer_data;
    const method=stripeId(intent.payment_method);
    if(claim.order_id!==orderId||claim.amount_cents!==intent.amount||
      intent.id!==claim.intent_id||!directOk||
      intent.application_fee_amount!==claim.fee_cents||
      (intent.status==='succeeded'&&!method))
      throw new Error('Auction payment does not match its claim');
  }
  const state=intentLiveState(intent);
  if(state==='paid'&&intent.amount_received!==intent.amount)throw new Error('Unexpected auction payment amount');
  if(state==='canceled'&&intent.amount_received!==0)throw new Error('Unexpected auction payment amount');
  const client=admin();
  let email:string|null=null;
  if(state==='paid'){
    const o=await client.from('orders').select('buyer_id').eq('id',orderId).single();
    if(o.error)throw o.error;
    const u=await client.auth.admin.getUserById(o.data.buyer_id);
    email=u.data?.user?.email??null;
  }
  let result=await client.rpc('set_live_winner_payment',{p_order:orderId,p_intent:intent.id,p_amount:intent.amount,
    p_mode:intent.livemode,p_state:state,p_buyer_email:email});
  // Older database revisions do not accept the distinct 'canceled' state yet
  // (the Phase 11 release candidate widens it). Store it as the
  // definitive-failure 'declined' state there so restart/relist still
  // works, while the seller-facing state returned here stays 'canceled'.
  if(result.error&&state==='canceled'&&/invalid automatic payment/i.test(result.error.message??''))
    result=await client.rpc('set_live_winner_payment',{p_order:orderId,p_intent:intent.id,p_amount:intent.amount,
      p_mode:intent.livemode,p_state:'declined',p_buyer_email:email});
  if(result.error)throw result.error;
  if(state==='paid'&&result.data===true)await notifyOrder(orderId,'purchase');
  return state;
}

// Winner-only settlement: claim (one order, 7% fee and seller destination
// pinned) -> create the PaymentIntent unconfirmed -> bind it to the order
// -> confirm off-session with automatic capture. Stripe idempotency keys
// are per order, so a crash/retry at any step replays the same intent and
// a second charge for the order is impossible. Settlement drains even when
// the bidding flag is off; only new rounds/bids are gated (env flag plus
// the default-closed DB controls checked inside the claim/bid RPCs).
// Direct Charges (owner decision 2026-12-26): intent on the seller's
// connected account, 7% application fee, buyer's saved card cloned onto
// the seller account at settlement. See live-auction-payment-policy.ts.
export async function processLiveWinner(listingId:string):Promise<LivePaymentState|null>{
  const client=admin(),billing=stripe();
  const result=await client.rpc('claim_live_winner_settlement',{p_listing:listingId,p_mode:stripeLiveMode()}).maybeSingle();
  if(missingRpc(result.error,'claim_live_winner_settlement'))return null;
  if(result.error)throw result.error;
  const claim=result.data as Claim|null;
  if(!claim)return null;
  if(!claim.claimed)return claim.state;
  const stripeAccount=winnerChargeStripeAccount(claim.stripe_account_id);
  const intentOptions={...fastStripe,...(stripeAccount?{stripeAccount}:{})};
  try{
    let bound=claim;
    let intent:Stripe.PaymentIntent;
    if(!claim.intent_id){
      // Clone the buyer's platform payment method onto the seller account;
      // platform customer/PM ids do not work under a Stripe-Account header.
      // Idempotency key is per order, so retries replay the same clone.
      let clonedPaymentMethod:string|undefined;
      if(stripeAccount){
        const clone=await billing.paymentMethods.create(
          {customer:claim.buyer_customer,payment_method:claim.buyer_payment_method},
          {...intentOptions,idempotencyKey:'live-winner-pm-clone-'+claim.order_id});
        if(clone.type!=='card')throw new Error('Unexpected cloned payment method');
        clonedPaymentMethod=clone.id;
      }
      intent=await billing.paymentIntents.create(
        winnerChargeCreateParams(claim,listingId,clonedPaymentMethod) as Stripe.PaymentIntentCreateParams,
        {...intentOptions,idempotencyKey:'live-winner-charge-'+claim.order_id});
      if(intent.livemode!==stripeLiveMode()||intent.capture_method!=='automatic'||
        intent.amount!==claim.amount_cents||intent.application_fee_amount!==claim.fee_cents||
        intent.metadata.soldkicks_auto_order_id!==claim.order_id||
        Boolean(intent.transfer_data))
        throw new Error('Unexpected winner charge');
      const bind=await client.rpc('bind_live_winner_intent',{p_order:claim.order_id,p_intent:intent.id});
      if(bind.error)throw bind.error;
      bound={...claim,intent_id:intent.id};
    }else{
      intent=await billing.paymentIntents.retrieve(claim.intent_id,{},intentOptions);
    }
    const state=await syncWinnerIntent(intent,bound);
    if(state!=='processing'||intent.status!=='requires_confirmation')return state;
    try{
      intent=await billing.paymentIntents.confirm(intent.id,
        {off_session:true,payment_method:stripeId(intent.payment_method)??claim.buyer_payment_method},
        {...intentOptions,idempotencyKey:'live-winner-confirm-'+claim.order_id});
    }catch(error){
      // An explicit issuer outcome (decline / authentication required) is
      // definitive feedback; reconcile from the intent itself. Anything
      // uncertain stays processing — never a replacement charge, never a
      // relist — and the worker/webhook retry the same bound intent.
      if(!(error instanceof Stripe.errors.StripeCardError))throw error;
      const attached=(error as Stripe.errors.StripeCardError&{payment_intent?:Stripe.PaymentIntent}).payment_intent;
      intent=attached?.id===bound.intent_id?attached
        :await billing.paymentIntents.retrieve(bound.intent_id!,{},intentOptions);
    }
    return await syncWinnerIntent(intent,bound);
  }catch(error){
    const type=error instanceof Stripe.errors.StripeError?error.type:'internal';
    console.error('Automatic auction payment awaiting reconciliation',{type});
    return 'processing';
  }
}
