import Stripe from 'stripe';
import {z} from 'zod';
import {admin,origin,RequestError,stripe} from '@/lib/server';
import {notifyOrder} from '@/lib/email';
import {bidAuthorizationError,intentLiveState,winningCaptureParams,liveBidConsentVersion,liveBidSetupRequired,type LivePaymentState} from '@/lib/live-auction-payment-policy';

export const auctionPayEnabled=()=>process.env.LIVE_AUCTION_AUTOPAY_ENABLED==='true';
export const stripeLiveMode=()=>process.env.STRIPE_MODE==='live';
export const liveBidShipping=z.object({
  name:z.string().trim().min(1).max(120),
  address:z.object({line1:z.string().trim().min(1).max(150),line2:z.string().trim().max(100).optional(),
    city:z.string().trim().min(1).max(100),state:z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
    postal_code:z.string().trim().regex(/^\d{5}(?:-\d{4})?$/),country:z.literal('US')}).strict(),
}).strict();

type Claim={order_id:string;amount_cents:number;fee_cents:number;stripe_account_id:string;
  buyer_customer:string;buyer_payment_method:string;shipping:Stripe.PaymentIntentCreateParams.Shipping;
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
type Hold={id:string;amount_cents:number;fee_cents:number;destination:string};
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

// Start on the same server request that observes an outbid or close. A failed
// attempt leaves the hold open in the ledger for the independent retry worker.
export async function releaseNow(listingId:string){
  if(!auctionPayEnabled())return;
  try{
    const result=await releaseUnusedLiveBidHolds(listingId);
    if(result.retries)console.warn('Live auction hold release will retry',{retries:result.retries});
  }catch{
    console.warn('Live auction hold release will be reconciled by the worker');
  }
}

export async function placeFundedLiveBid(
  buyer:{id:string;stripe_customer_id:string|null},listingId:string,roomId:string,roundStartedAt:string,amountCents:number,
){
  const {shipping,...card}=await authorizedBidCard(buyer);
  const client=admin(),billing=stripe();
  const prepared=await client.rpc('prepare_live_bid_hold',{
    p_id:crypto.randomUUID(),p_user:buyer.id,p_room:roomId,p_listing:listingId,p_mode:card.p_mode,
    p_round:roundStartedAt,p_amount:amountCents,
  });
  if(prepared.error?.code==='P0001')throw new RequestError(prepared.error.message,409);
  if(prepared.error)throw prepared.error;
  const hold=prepared.data as Hold;
  let registered:Release|undefined;
  let bidRejected=false;
  try{
    // Create without confirming. If the database write fails, there is no bank hold.
    const initial=await billing.paymentIntents.create({
      amount:hold.amount_cents,currency:'usd',customer:card.p_customer,
      allowed_payment_method_types:['card'],capture_method:'manual',shipping,
      application_fee_amount:hold.fee_cents,transfer_data:{destination:hold.destination},
      metadata:{soldkicks_live_hold:hold.id},
    },{...fastStripe,idempotencyKey:'live-bid-hold-create-'+hold.id});
    if(initial.livemode!==card.p_mode||initial.capture_method!=='manual'||initial.amount!==hold.amount_cents||
      initial.metadata.soldkicks_live_hold!==hold.id)throw new Error('Unexpected bid authorization');
    const bound=await client.from('live_bid_holds').update({stripe_intent_id:initial.id})
      .eq('id',hold.id).is('released_at',null).is('stripe_intent_id',null).select('id').maybeSingle();
    if(bound.error)throw bound.error;
    if(!bound.data)throw new RequestError('The card check expired. Try again.',409);
    registered={id:hold.id,stripe_intent_id:initial.id};
    let intent:Stripe.PaymentIntent;
    try{
      intent=await billing.paymentIntents.confirm(initial.id,{off_session:true,payment_method:card.p_method},
        {...fastStripe,idempotencyKey:'live-bid-hold-confirm-'+hold.id});
    }catch(error){
      if(error instanceof Stripe.errors.StripeCardError){
        bidRejected=true;
        throw new RequestError(bidAuthorizationError({code:error.code,decline_code:error.decline_code}),402);
      }
      throw error;
    }
    if(intent.livemode!==card.p_mode||intent.currency!=='usd'||intent.status!=='requires_capture'||intent.capture_method!=='manual'||
      intent.amount!==hold.amount_cents||intent.amount_capturable!==hold.amount_cents||intent.amount_received!==0||
      stripeId(intent.customer)!==card.p_customer||stripeId(intent.payment_method)!==card.p_method||
      stripeId(intent.transfer_data?.destination)!==hold.destination||intent.application_fee_amount!==hold.fee_cents){
      bidRejected=true;
      throw new RequestError(bidAuthorizationError(intent.last_payment_error??{code:intent.status}),402);
    }
    const placed=await client.rpc('place_authorized_live_bid',{
      p_hold:hold.id,p_user:buyer.id,p_listing:listingId,p_room:roomId,
      p_intent:intent.id,p_capturable:intent.amount_capturable,...card,
    });
    if(placed.error?.code==='P0001'){
      bidRejected=true;
      throw new RequestError(placed.error.message,409);
    }
    if(placed.error)throw placed.error;
    await releaseNow(listingId);
    return placed.data;
  }catch(error){
    // A lost response can hide an accepted bid. Only cancel on a known rejection;
    // the worker classifies uncertain requests from the committed database state.
    if(bidRejected&&registered){
      const ref=registered;
      try{await releaseHold(ref,billing);}catch{/* Worker retries. */}
    }
    if(error instanceof RequestError)throw error;
    console.error('Live bid authorization awaiting reconciliation');
    throw new RequestError('Could not confirm the bid yet. Check the live bid list before retrying.',503);
  }
}

export async function syncWinnerIntent(intent:Stripe.PaymentIntent, claim?:Claim):Promise<LivePaymentState>{
  const orderId=intent.metadata.soldkicks_auto_order_id??claim?.order_id;
  if(!orderId||!z.uuid().safeParse(orderId).success||intent.livemode!==stripeLiveMode()||intent.currency!=='usd')
    throw new Error('Unexpected auction payment');
  if(claim&&(claim.order_id!==orderId||claim.amount_cents!==intent.amount||
      intent.id!==claim.intent_id||intent.capture_method!=='manual'||
      (['requires_capture','succeeded'].includes(intent.status)&&stripeId(intent.payment_method)!==claim.buyer_payment_method)||
      stripeId(intent.customer)!==claim.buyer_customer||stripeId(intent.transfer_data?.destination)!==claim.stripe_account_id||
      intent.application_fee_amount!==claim.fee_cents))throw new Error('Auction payment does not match its claim');
  const state=intentLiveState(intent);
  if(state==='paid'&&intent.amount_received!==intent.amount)throw new Error('Unexpected auction payment amount');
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
  // (see supabase/release-candidates/soldkicks-live-winner-canceled-state.sql).
  // Store it as the definitive-failure 'declined' state there so restart/relist
  // still works, while the seller-facing state returned here stays 'canceled'.
  if(result.error&&state==='canceled')
    result=await client.rpc('set_live_winner_payment',{p_order:orderId,p_intent:intent.id,p_amount:intent.amount,
      p_mode:intent.livemode,p_state:'declined',p_buyer_email:email});
  if(result.error)throw result.error;
  if(state==='paid')await notifyOrder(orderId,'purchase');
  return state;
}

export async function processLiveWinner(listingId:string):Promise<LivePaymentState|null>{
  if(!auctionPayEnabled())return null;
  const client=admin(),billing=stripe();
  const result=await client.rpc('claim_live_winner_payment',{p_listing:listingId,p_mode:stripeLiveMode()}).maybeSingle();
  if(result.error)throw result.error;
  const claim=result.data as Claim|null;
  if(!claim||!claim.claimed)return claim?.state??null;
  if(!claim.intent_id)return 'processing'; // No unbacked winner ever creates a replacement charge.
  try{
    let intent=await billing.paymentIntents.retrieve(claim.intent_id,{},fastStripe);
    const state=await syncWinnerIntent(intent,claim);
    if(state!=='processing'||intent.status!=='requires_capture')return state;
    if(intent.amount_capturable!==claim.amount_cents||intent.amount_received!==0)
      throw new Error('Winning authorization amount changed');
    try{
      intent=await billing.paymentIntents.capture(intent.id,winningCaptureParams(claim.order_id,claim.amount_cents),
        {...fastStripe,idempotencyKey:'live-winner-capture-'+claim.order_id});
    }catch(error){
      // Resolve an explicit bank rejection only. An uncertain capture stays
      // processing, never creates a second charge, and cannot be relisted.
      if(!(error instanceof Stripe.errors.StripeCardError))throw error;
      intent=await billing.paymentIntents.retrieve(claim.intent_id,{},fastStripe);
      if(intent.status==='requires_capture'&&intent.amount_received===0)
        intent=await billing.paymentIntents.cancel(intent.id,{},
          {...fastStripe,idempotencyKey:'live-winner-capture-declined-'+claim.order_id});
    }
    return await syncWinnerIntent(intent,claim);
  }catch(error){
    const type=error instanceof Stripe.errors.StripeError?error.type:'internal';
    console.error('Automatic auction payment awaiting reconciliation',{type});
    return 'processing';
  }
}
