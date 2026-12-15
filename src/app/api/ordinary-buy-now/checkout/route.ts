import {ordinaryBuyNowCapRehearsal} from '@/lib/ordinary-buy-now-cap-rehearsal';
import {z} from 'zod';
import {ordinaryBetaShipTo,ordinaryOregonPilotShipTo,sameOrdinaryShipTo} from '@/lib/ordinary-beta-shipping';
import {ordinaryCheckoutIntakePaused} from '@/lib/ordinary-buy-now-onboarding';
import {admin,endpoint,RequestError,requireListingTradeAccess} from '@/lib/server';
import {ordinaryActor,ordinaryCanList,ordinaryRuntime} from '@/lib/ordinary-buy-now-runtime';
import {ordinaryAccountIncludes,ordinaryCheckoutParams,ordinaryDirectFlow,ordinarySellerReady} from '@/lib/ordinary-buy-now-payments';

export const POST=endpoint(async request=>{
  if(ordinaryCheckoutIntakePaused(process.env))throw new RequestError('Buy Now checkout is temporarily paused.',503);
  const input=z.object({listingId:z.uuid(),shipTo:z.unknown()}).strict().parse(await request.json());
  const destination=ordinaryBetaShipTo.safeParse(input.shipTo);
  if(!destination.success)throw new RequestError('Use a valid shipping address in a participating U.S. state. New York shipping is not available during this beta.',400);
  const {listingId}=input;
  const config=await ordinaryRuntime();
  const capRehearsal=ordinaryBuyNowCapRehearsal();
  const capMode=config.livemode?'live':capRehearsal?'sandbox':null;
  if(capMode==='live'&&!ordinaryOregonPilotShipTo(destination.data))
    throw new RequestError('This Buy Now pilot accepts only verified Oregon shipping addresses.',400);
  if(request.headers.get('origin')!==config.origin||(capMode&&new URL(request.url).origin!==config.origin))
    throw new RequestError('Invalid checkout origin.',403);
  const buyer=await ordinaryActor();
  await requireListingTradeAccess(listingId,buyer.id);
  const db=admin();
  const marked=await db.from('sneaker_listings').select('seller_id').eq('id',listingId).eq('ordinary_buy_now',true).maybeSingle();
  if(marked.error||!marked.data||!await ordinaryCanList(marked.data.seller_id))
    throw new RequestError('This pair is unavailable for checkout.',409);
  if(capRehearsal&&config.livemode)throw new RequestError('Beta checkout is unavailable.',503);
  const {data:order,error}=await (capMode==='live'
    ?db.rpc('reserve_ordinary_buy_now_live_beta',{p_listing:listingId,p_buyer:buyer.id,p_ship_to:destination.data})
    :capMode==='sandbox'
    ?db.rpc('reserve_ordinary_buy_now_cap_rehearsal',{p_listing:listingId,p_buyer:buyer.id})
    :db.rpc('reserve_ordinary_buy_now',{p_listing:listingId,p_buyer:buyer.id,p_livemode:false})
  ).single();
  if(error?.code==='P0001')throw new RequestError('This pair is unavailable for checkout.',409);
  if(error||!order)throw new RequestError('Could not reserve this pair.',503);
  const o=order as {id:string;buyer_id:string;seller_id:string;destination:string;title:string;total_cents:number;
    session_id:string|null;session_started_at:string|null;beta_ship_to:unknown;expires_at:string;state:string;livemode:boolean};
  if(o.buyer_id!==buyer.id||o.state!=='reserved'||o.livemode!==config.livemode)throw new RequestError('This reservation closed.',409);
  const verifyBetaReservation=async()=>{
    if(!capMode)return;
    const procedure=capMode==='live'?'ordinary_buy_now_live_beta_authorized':'ordinary_buy_now_cap_rehearsal_authorized';
    const {data,error}=await db.rpc(procedure,capMode==='live'
      ?{p_order:o.id,p_buyer:buyer.id,p_ship_to:destination.data}
      :{p_order:o.id,p_buyer:buyer.id});
    if(error)throw new RequestError('Beta checkout is unavailable.',503);
    if(data!==true)throw new RequestError('This beta checkout is not available.',409);
  };
  await verifyBetaReservation();
  const pinned=ordinaryBetaShipTo.safeParse(o.beta_ship_to);
  if((capMode==='live'||o.session_started_at||o.session_id||o.beta_ship_to!=null)&&
    (!pinned.success||!sameOrdinaryShipTo(pinned.data,destination.data)))
    throw new RequestError('This checkout already has a different shipping address. Let it expire before changing the destination.',409);
  const shipTo=pinned.success?pinned.data:destination.data;
  const seller=await config.stripe.v2.core.accounts.retrieve(o.destination,{include:[...ordinaryAccountIncludes]});
  if(o.destination===config.platformId||seller.id!==o.destination||!ordinarySellerReady(seller,o.seller_id,o.livemode))throw new RequestError('Seller checkout is unavailable.',409);
  const fixedExpiry=Math.floor(Date.parse(o.expires_at)/1000);
  if(!o.session_id&&fixedExpiry-Math.floor(Date.now()/1000)<31*60)
    throw new RequestError('This reservation needs reconciliation. Contact support.',409);
  if(!o.session_started_at){
    const started=db.from('ordinary_buy_now_orders').update({session_started_at:new Date().toISOString(),beta_ship_to:shipTo})
      .eq('id',o.id).eq('buyer_id',buyer.id).eq('livemode',o.livemode).eq('state','reserved')
      .is('session_started_at',null);
    // In live mode the reservation transaction already set the immutable pin.
    const attempt=await (capMode==='live'?started.not('beta_ship_to','is',null):started.is('beta_ship_to',null))
      .select('id').maybeSingle();
    if(attempt.error)throw new RequestError('Could not start this checkout safely.',503);
    if(!attempt.data)throw new RequestError('Checkout is already starting. Please retry with the same address.',409);
    // If this is a retry, same pinned Checkout parameters and idempotency key
    // will be used. The 31-minute bound above stops retries well before expiry.
  }
  if(!o.session_id)await verifyBetaReservation();
  let session;
  try{session=o.session_id?await config.stripe.checkout.sessions.retrieve(o.session_id,{}, {stripeAccount:o.destination}):
    await config.stripe.checkout.sessions.create({
      ...ordinaryCheckoutParams({id:o.id,sellerId:o.seller_id,destination:o.destination,totalCents:o.total_cents,
        merchandiseCents:o.total_cents,livemode:o.livemode},o.title,config.origin,shipTo),expires_at:fixedExpiry,
    },{stripeAccount:o.destination,idempotencyKey:'sk_ord_direct_checkout_'+o.id});
  }catch{
    // Provider errors can echo shipping PII; do not let the generic handler log them.
    throw new RequestError('Secure checkout could not start. Please try again.',503);
  }
  if(session.livemode!==o.livemode||session.client_reference_id!==o.id||session.amount_total!==o.total_cents||
    session.currency!=='usd'||session.shipping_address_collection||session.status!=='open'||!session.url||session.metadata?.soldkicks_flow!==ordinaryDirectFlow||session.metadata?.soldkicks_destination!==o.destination)
    throw new RequestError('Checkout session does not match the reservation.',409);
  const hosted=new URL(session.url);
  if(hosted.origin!=='https://checkout.stripe.com'||hosted.username||hosted.password)
    throw new RequestError('Invalid Stripe Checkout link.',503);
  const bound=await db.from('ordinary_buy_now_orders').update({session_id:session.id})
    .eq('id',o.id).eq('buyer_id',buyer.id).eq('state','reserved').eq('livemode',o.livemode)
    .or('session_id.is.null,session_id.eq.'+session.id).select('id').maybeSingle();
  if(bound.error||!bound.data)throw new RequestError('Could not bind this checkout.',409);
  await requireListingTradeAccess(listingId,buyer.id);
  await verifyBetaReservation();
  return {url:hosted.href};
});
