import Stripe from 'stripe';
import {z} from 'zod';
import {admin,origin,RequestError,stripe} from '@/lib/server';
import {notifyOrder} from '@/lib/email';
import {intentLiveState,liveBidConsentVersion,liveBidSetupRequired,type LivePaymentState} from '@/lib/live-auction-payment-policy';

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
  const draft=await admin().from('live_bid_consents').select('consent_id,customer_id,setup_session_id')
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
  return {p_consent:saved.consent_id,p_customer:saved.customer_id,p_method:pm.id,p_mode:mode};
}

export async function syncWinnerIntent(intent:Stripe.PaymentIntent, claim?:Claim,bindOnly=false):Promise<LivePaymentState>{
  const orderId=intent.metadata.soldkicks_auto_order_id;
  if(!orderId||!z.uuid().safeParse(orderId).success||intent.livemode!==stripeLiveMode()||intent.currency!=='usd')
    throw new Error('Unexpected auction payment');
  if(claim&&(claim.order_id!==orderId||claim.amount_cents!==intent.amount||
      stripeId(intent.customer)!==claim.buyer_customer||stripeId(intent.transfer_data?.destination)!==claim.stripe_account_id||
      intent.application_fee_amount!==claim.fee_cents))throw new Error('Auction payment does not match its claim');
  const state=bindOnly?'processing':intentLiveState(intent);
  if(state==='paid'&&intent.amount_received!==intent.amount)throw new Error('Unexpected auction payment amount');
  const client=admin();
  let email:string|null=null;
  if(state==='paid'){
    const o=await client.from('orders').select('buyer_id').eq('id',orderId).single();
    if(o.error)throw o.error;
    const u=await client.auth.admin.getUserById(o.data.buyer_id);
    email=u.data?.user?.email??null;
  }
  const result=await client.rpc('set_live_winner_payment',{p_order:orderId,p_intent:intent.id,p_amount:intent.amount,
    p_mode:intent.livemode,p_state:state,p_buyer_email:email});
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
  let intent:Stripe.PaymentIntent;
  try{
    intent=claim.intent_id?await billing.paymentIntents.retrieve(claim.intent_id):
      await billing.paymentIntents.create({
        amount:claim.amount_cents,currency:'usd',customer:claim.buyer_customer,
        allowed_payment_method_types:['card'],shipping:claim.shipping,
        application_fee_amount:claim.fee_cents,transfer_data:{destination:claim.stripe_account_id},
        metadata:{soldkicks_auto_order_id:claim.order_id},
      },{idempotencyKey:'live-winner-intent-'+claim.order_id,timeout:9000,maxNetworkRetries:0});
    await syncWinnerIntent(intent,claim,true);
    if((intent.status==='requires_confirmation'||intent.status==='requires_payment_method')&&!intent.last_payment_error){
      try{
        intent=await billing.paymentIntents.confirm(intent.id,
          {off_session:true,payment_method:claim.buyer_payment_method},
          {idempotencyKey:'live-winner-confirm-'+claim.order_id,timeout:9000,maxNetworkRetries:0});
      }catch(error){
        const rejected=error instanceof Stripe.errors.StripeCardError||
          error instanceof Stripe.errors.StripeInvalidRequestError&&error.code==='resource_missing';
        if(!rejected)throw error;
        intent=await billing.paymentIntents.retrieve(intent.id);
        if(intent.status==='requires_payment_method'&&!intent.last_payment_error){
          const reason=error.code==='authentication_required'?'needs_action':'declined';
          const saved=await client.rpc('set_live_winner_payment',{p_order:claim.order_id,p_intent:intent.id,
            p_amount:claim.amount_cents,p_mode:intent.livemode,p_state:reason});
          if(saved.error)throw saved.error;
          return reason;
        }
      }
    }
    return await syncWinnerIntent(intent,claim);
  }catch(error){
    // Unknown outcomes stay processing; the same order and Stripe idempotency keys are retried.
    // Do not relist or take another payment on a network or provider error.
    const type=error instanceof Stripe.errors.StripeError?error.type:'internal';
    console.error('Automatic auction payment awaiting reconciliation',{type});
    return 'processing';
  }
}
