import {z} from 'zod';
import {account,admin,endpoint,RequestError,stripe,viewer} from '@/lib/server';
import {winnerChargeStripeAccount} from '@/lib/live-auction-payment-policy';
import {directFirst} from '@/lib/checkout-routing';

const activeMode=()=>process.env.STRIPE_MODE==='live';

export async function GET(request:Request){
  const seller=await viewer();
  if(!seller) return Response.json({error:'Log in to continue'},{status:401});
  const parsed=z.uuid().optional().safeParse(new URL(request.url).searchParams.get('roomId')??undefined);
  if(!parsed.success) return Response.json({error:'Invalid room'},{status:400});
  const query=admin().from('orders').select('id,listing_id,sneaker_title,sneaker_listings!inner(stream_id,status)')
    .eq('seller_id',seller.id).eq('is_official',false).eq('payment_livemode',activeMode())
    .not('live_payment_declined_at','is',null).is('live_payment_relisted_at',null)
    .in('status',['pending','expired']).eq('sneaker_listings.status','active')
    .order('live_payment_declined_at',{ascending:false}).limit(20);
  if(parsed.data) query.eq('sneaker_listings.stream_id',parsed.data);
  const auto=admin().from('orders').select('id,listing_id,sneaker_title,live_auction_payments!inner(state),sneaker_listings!inner(stream_id,status)')
    .eq('seller_id',seller.id).eq('payment_livemode',activeMode()).eq('status','pending')
    .in('live_auction_payments.state',['declined','needs_action','canceled']).eq('sneaker_listings.status','active').limit(20);
  if(parsed.data)auto.eq('sneaker_listings.stream_id',parsed.data);
  const [legacy,automatic]=await Promise.all([query,auto]);
  const {data,error}=legacy;
  if(error||automatic.error) return Response.json({error:'Payment alerts are unavailable'},{status:503});
  return Response.json([...data.map(order=>({id:order.id,listingId:order.listing_id,title:order.sneaker_title||'Winning live auction'})),
    ...automatic.data.map(order=>({id:order.id,listingId:order.listing_id,title:order.sneaker_title||'Winning live auction',
      state:order.live_auction_payments[0]?.state,
      needsAction:order.live_auction_payments[0]?.state==='needs_action'}))],
    {headers:{'Cache-Control':'private, no-store'}});
}

export const POST=endpoint(async request=>{
  const seller=await account();
  if(!seller.seller_verified) throw new RequestError('Complete seller verification first',403);
  const {orderId}=z.object({orderId:z.uuid()}).strict().parse(await request.json());
  const client=admin();
  const automatic=await client.from('orders').select('stripe_payment_intent_id,amount_cents,stripe_account_id,live_auction_payments!inner(state)')
    .eq('id',orderId).eq('seller_id',seller.id).eq('payment_livemode',activeMode()).eq('status','pending').maybeSingle();
  if(automatic.error)throw automatic.error;
  if(automatic.data){
    const id=automatic.data.stripe_payment_intent_id;
    if(!id||!['declined','needs_action','canceled'].includes(automatic.data.live_auction_payments[0]?.state))
      throw new RequestError('Payment is still processing. Do not restart yet.',409);
    const billing=stripe();
    // Direct charge: winner intent lives on the seller's connected
    // account, so retrieve/cancel under its Stripe-Account header.
    const stripeAccount=winnerChargeStripeAccount(automatic.data.stripe_account_id??'');
    const intentOptions=stripeAccount?{stripeAccount}:{};
    let intent=await billing.paymentIntents.retrieve(id,{},intentOptions);
    // New winner charges are automatic-capture with order metadata from
    // creation; legacy manual-capture holds drain through the same restart.
    const automaticCharge=intent.capture_method==='automatic'&&
      intent.metadata.soldkicks_auto_order_id===orderId;
    const legacyHold=intent.capture_method==='manual'&&Boolean(intent.metadata.soldkicks_live_hold)&&
      (!intent.metadata.soldkicks_auto_order_id||intent.metadata.soldkicks_auto_order_id===orderId);
    if(intent.livemode!==activeMode()||(!automaticCharge&&!legacyHold)||
      intent.amount!==automatic.data.amount_cents||intent.amount_received>0||
      !['requires_payment_method','requires_confirmation','requires_action','canceled'].includes(intent.status))
      throw new RequestError('The payment is no longer safe to restart.',409);
    if(intent.status!=='canceled')intent=await billing.paymentIntents.cancel(id,{},
      {...intentOptions,idempotencyKey:'live-winner-restart-'+orderId});
    if(intent.status!=='canceled')throw new RequestError('Stripe did not close the unpaid payment.',409);
    const done=await client.rpc('restart_automatic_live_bid',{p_order:orderId,p_seller:seller.id,p_intent:id,p_mode:activeMode()});
    if(done.error)throw done.error;
    return {restarted:done.data===true};
  }
  const {data:order,error}=await client.from('orders').select('stripe_session_id,stripe_account_id')
    .eq('id',orderId).eq('seller_id',seller.id).eq('is_official',false)
    .eq('payment_livemode',activeMode()).not('live_payment_declined_at','is',null)
    .is('live_payment_relisted_at',null).in('status',['pending','expired']).maybeSingle();
  if(error) throw error;
  if(!order?.stripe_session_id) throw new RequestError('This checkout is no longer eligible for restart.',409);
  const billing=stripe();
  const sessionId=order.stripe_session_id;
  // Direct charge: the declined Checkout session lives on the seller's
  // connected account. Legacy destination-charge sessions fall back to
  // the platform context (resource_missing only).
  const found=await directFirst(order.stripe_account_id||undefined,
    options=>billing.checkout.sessions.retrieve(sessionId,{expand:['payment_intent']},options));
  const sessionOptions=found.options;
  const readSession=()=>billing.checkout.sessions.retrieve(sessionId,{expand:['payment_intent']},sessionOptions);
  let session=found.value;
  function checkUnpaid(){
    const intent=session.payment_intent;
    if(session.livemode!==activeMode() || session.metadata?.order_id!==orderId ||
       session.mode!=='payment'||session.status==='complete'||session.payment_status!=='unpaid' ||
       typeof intent==='string' || (intent && !['requires_payment_method','canceled'].includes(intent.status))){
      throw new RequestError('This payment is no longer declined or is being processed. Refresh your orders.',409);
    }
  }
  checkUnpaid();
  if(session.status==='open'){
    try{await billing.checkout.sessions.expire(session.id,{},sessionOptions);}
    catch{
      // A concurrent seller action or natural expiration can win this race.
      session=await readSession();
      if(session.status!=='expired') throw new RequestError('Stripe could not close this checkout. No auction was restarted.',409);
    }
    session=await readSession();
  }
  checkUnpaid();
  if(session.status!=='expired') throw new RequestError('Stripe has not closed this checkout yet.',409);
  const {data,error:restartError}=await client.rpc('restart_declined_live_bid',{
    p_order:orderId,p_seller:seller.id,p_session:session.id,
  });
  if(restartError?.code==='P0001') throw new RequestError(restartError.message,409);
  if(restartError) throw restartError;
  return {restarted:data===true};
});
