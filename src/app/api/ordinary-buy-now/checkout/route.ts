import {z} from 'zod';
import {ordinaryCheckoutIntakePaused} from '@/lib/ordinary-buy-now-onboarding';
import {admin,endpoint,RequestError,requireListingTradeAccess} from '@/lib/server';
import {ordinaryActor,ordinaryCanList,ordinaryRuntime} from '@/lib/ordinary-buy-now-runtime';
import {ordinaryAccountIncludes,ordinaryCheckoutParams,ordinaryDirectFlow,ordinarySellerReady} from '@/lib/ordinary-buy-now-payments';

export const POST=endpoint(async request=>{
  if(ordinaryCheckoutIntakePaused(process.env))throw new RequestError('Buy Now checkout is temporarily paused.',503);
  const config=await ordinaryRuntime();
  if(request.headers.get('origin')!==config.origin)throw new RequestError('Invalid checkout origin.',403);
  const buyer=await ordinaryActor();
  const {listingId}=z.object({listingId:z.uuid()}).strict().parse(await request.json());
  await requireListingTradeAccess(listingId,buyer.id);
  const db=admin();
  const marked=await db.from('sneaker_listings').select('seller_id').eq('id',listingId).eq('ordinary_buy_now',true).maybeSingle();
  if(marked.error||!marked.data||!await ordinaryCanList(marked.data.seller_id))
    throw new RequestError('This pair is unavailable for checkout.',409);
  const {data:order,error}=await db.rpc('reserve_ordinary_buy_now',{
    p_listing:listingId,p_buyer:buyer.id,p_livemode:config.livemode,
  }).single();
  if(error?.code==='P0001')throw new RequestError('This pair is unavailable for checkout.',409);
  if(error||!order)throw new RequestError('Could not reserve this pair.',503);
  const o=order as {id:string;buyer_id:string;seller_id:string;destination:string;title:string;total_cents:number;
    session_id:string|null;expires_at:string;state:string;livemode:boolean};
  if(o.buyer_id!==buyer.id||o.state!=='reserved'||o.livemode!==config.livemode)throw new RequestError('This reservation closed.',409);
  const seller=await config.stripe.v2.core.accounts.retrieve(o.destination,{include:[...ordinaryAccountIncludes]});
  if(o.destination===config.platformId||seller.id!==o.destination||!ordinarySellerReady(seller,o.seller_id,o.livemode))throw new RequestError('Seller checkout is unavailable.',409);
  const fixedExpiry=Math.floor(Date.parse(o.expires_at)/1000);
  if(!o.session_id&&fixedExpiry-Math.floor(Date.now()/1000)<31*60)
    throw new RequestError('This reservation needs reconciliation. Contact support.',409);
  if(!o.session_id){
    const attempt=await db.from('ordinary_buy_now_orders').update({session_started_at:new Date().toISOString()})
      .eq('id',o.id).eq('state','reserved').is('session_started_at',null).select('id').maybeSingle();
    if(attempt.error)throw new RequestError('Could not start this checkout safely.',503);
    // If this is a retry, same pinned Checkout parameters and idempotency key
    // will be used. The 31-minute bound above stops retries well before expiry.
  }
  const session=o.session_id?await config.stripe.checkout.sessions.retrieve(o.session_id,{}, {stripeAccount:o.destination}):
    await config.stripe.checkout.sessions.create({
      ...ordinaryCheckoutParams({id:o.id,sellerId:o.seller_id,destination:o.destination,totalCents:o.total_cents,
        merchandiseCents:o.total_cents,livemode:o.livemode},o.title,config.origin),expires_at:fixedExpiry,
    },{stripeAccount:o.destination,idempotencyKey:'sk_ord_direct_checkout_'+o.id});
  if(session.livemode!==o.livemode||session.client_reference_id!==o.id||session.amount_total!==o.total_cents||
    session.currency!=='usd'||session.status!=='open'||!session.url||session.metadata?.soldkicks_flow!==ordinaryDirectFlow||session.metadata?.soldkicks_destination!==o.destination)
    throw new RequestError('Checkout session does not match the reservation.',409);
  const hosted=new URL(session.url);
  if(hosted.origin!=='https://checkout.stripe.com'||hosted.username||hosted.password)
    throw new RequestError('Invalid Stripe Checkout link.',503);
  const bound=await db.from('ordinary_buy_now_orders').update({session_id:session.id})
    .eq('id',o.id).eq('buyer_id',buyer.id).eq('state','reserved').eq('livemode',o.livemode)
    .or('session_id.is.null,session_id.eq.'+session.id).select('id').maybeSingle();
  if(bound.error||!bound.data)throw new RequestError('Could not bind this checkout.',409);
  await requireListingTradeAccess(listingId,buyer.id);
  return {url:hosted.href};
});
