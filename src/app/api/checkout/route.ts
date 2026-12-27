import {officialFirstSaleCardOnly,officialFirstSaleCents,officialFirstSaleShipping,officialFirstSaleShippingDigest} from '@/lib/official-first-sale.mjs';
import {z} from 'zod';
import {buyerCard} from '@/lib/buyer-card';
import {checkoutPaymentData,checkoutStripeAccount} from '@/lib/checkout-routing';
import {productionStorefrontEnabled} from '../../../lib/storefront-production-rollout.mjs';
import {listingVariantSandbox} from '@/lib/listing-variant-rollout';
import {checkoutRoute,matchesOfficialLiveOrder} from '@/lib/official-checkout-policy';
import {account,admin,endpoint,origin,RequestError,requireListingTradeAccess,stripe,stripeForMode} from '@/lib/server';

export const POST=endpoint(async request=>{
  const buyer=await account();
  const {listingId,roomId}=z.object({listingId:z.uuid(),roomId:z.uuid().optional()}).strict().parse(await request.json());
  const client=admin();
  const itemState=await client.from('sneaker_listings').select('listing_type,live_auto_payment,is_official,storefront_duration_seconds,moderated_at,seller_id,status,style_code_sku,price_cents,is_dropship').eq('id',listingId).maybeSingle();
  if(listingVariantSandbox()||productionStorefrontEnabled()){
    // A bookmarked or hand-built legacy one-pair request must never bypass per-size stock.
    const grouped=await client.from('sneaker_listings').select('listing_group_id').eq('id',listingId).maybeSingle();
    if(grouped.error)throw grouped.error;
    if(grouped.data?.listing_group_id)throw new RequestError(listingVariantSandbox()?'Use the size selector for this listing’s Sandbox checkout.':'Multi-size checkout is not available for this listing.',409);
  }
  if(itemState.error)throw itemState.error;
  if(!itemState.data||itemState.data.moderated_at)throw new RequestError('This listing is unavailable.',409);
  await requireListingTradeAccess(listingId,buyer.id);
  if(itemState.data?.storefront_duration_seconds!=null)
    throw new RequestError('Storefront bids are in Preview. No payment is available.',409);
  if(itemState.data?.listing_type==='live_auction'&&itemState.data.live_auto_payment)
    throw new RequestError('This auction uses the saved card for the winning bid. Check your payment status.',409);
  const route=checkoutRoute(process.env,itemState.data,roomId);
  if(route==='preview')throw new RequestError('This listing is in preview. No payment is available yet.',409);
  if(route==='unavailable')throw new RequestError('This listing is unavailable.',409);
  const officialLive=route==='official-live';
  const shipping=officialLive?officialFirstSaleShipping(process.env,{listingId,buyerId:buyer.id,item:itemState.data}):null;
  if(officialLive&&!shipping)throw new RequestError('This Official checkout is not available.',409);
  const shippingDigest=shipping?officialFirstSaleShippingDigest(shipping):null;
  if(officialLive&&!shippingDigest)throw new RequestError('Official shipping is not verified.',409);
  // Signed-in Official buyers use hosted card entry; no sandbox customer or saved card is used.
  const customer=officialLive?null:await buyerCard(buyer);
  if(!officialLive&&!customer)throw new RequestError('Add a verified card to check out',409);
  const livemode=officialLive||process.env.STRIPE_MODE==='live';
  const reservation=officialLive
    ?client.rpc('reserve_official_first_sale',{p_listing:listingId,p_buyer:buyer.id,p_ship_sha256:shippingDigest!})
    :client.rpc('reserve_manual_market_checkout',{
      p_listing:listingId,p_user:buyer.id,p_room:roomId??null,p_livemode:livemode,
      p_official_enabled:process.env.VERCEL_ENV!=='production'&&process.env.OFFICIAL_CHECKOUT_ENABLED==='true',
    });
  const {data:order,error}=await reservation.single();
  if(officialLive&&(error?.code==='PGRST202'||error?.code==='42883'))throw new RequestError('Official first sale is unavailable.',409);
  if (error?.code==='P0001') throw new RequestError(error.message,409);
  if (error || !order) throw error || new Error('Missing order');
  const purchase=order as {id:string;is_official:boolean;payment_livemode:boolean|null;is_dropship?:boolean; amount_cents:number;fee_cents:number;stripe_account_id:string;checkout_expires_at:string;stripe_session_id:string|null;sneaker_title:string|null};
  if(officialLive&&(!matchesOfficialLiveOrder(purchase)||purchase.amount_cents!==officialFirstSaleCents||purchase.is_dropship))throw new Error('Invalid live Official reservation');
  let title=purchase.sneaker_title;
  let shippingCopy:string|undefined;
  if(!title||purchase.is_dropship){
    const {data:item,error:lookupError}=await client.from('sneaker_listings')
      .select('brand,model_name,shipping_min_days,shipping_max_days').eq('id',listingId).single();
    if(lookupError) throw lookupError;
    title??=item.brand+' '+item.model_name;
    if(purchase.is_dropship&&item.shipping_min_days!=null&&item.shipping_max_days!=null){
      const range=item.shipping_min_days===item.shipping_max_days?String(item.shipping_min_days):item.shipping_min_days+'–'+item.shipping_max_days;
      shippingCopy='Ships from a supplier. Estimated to ship in '+range+' days.';
    }
  }
  const billing=officialLive?stripeForMode(true):stripe();
  // Direct charge: independent-seller session lives on the seller's
  // connected account. The buyer's platform customer cannot be attached
  // there, so hosted Checkout collects the card on the seller account;
  // buyerCard above remains the saved-card eligibility check.
  const stripeAccount=checkoutStripeAccount(purchase);
  const sessionOptions=stripeAccount?{stripeAccount}:{};
  const session=purchase.stripe_session_id ? await billing.checkout.sessions.retrieve(purchase.stripe_session_id,{},sessionOptions) :
    await billing.checkout.sessions.create({
      mode:'payment', allowed_payment_method_types:['card'],
      line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:purchase.amount_cents,product_data:{name:title,...(shippingCopy?{description:shippingCopy}:{})}}}],
      ...(!shipping?{shipping_address_collection:{allowed_countries:['US'] as ['US']}}:{}),
      payment_intent_data:purchase.is_official?{
        ...checkoutPaymentData(purchase),
        ...(shipping?{shipping,metadata:{official_order_id:purchase.id,official_shipping_digest:shippingDigest!}}:{}),
      }:{
        ...checkoutPaymentData(purchase),metadata:{soldkicks_order_id:purchase.id},
      },
      metadata:{order_id:purchase.id,...(shippingDigest?{official_shipping_digest:shippingDigest}:{})}, expires_at:Math.floor(Date.parse(purchase.checkout_expires_at)/1000),
      success_url:origin()+'/profile?checkout=complete',cancel_url:origin()+'/profile?checkout=cancelled',
    },{...sessionOptions,idempotencyKey:'order-'+purchase.id});
  if(session.livemode!==livemode || session.metadata?.order_id!==purchase.id ||
    (officialLive&&(!officialFirstSaleCardOnly(session.payment_method_types)||session.metadata?.official_shipping_digest!==shippingDigest||session.amount_total!==officialFirstSaleCents||session.shipping_address_collection))) throw new Error('Checkout session mismatch');
  const binding=client.from('orders').update({stripe_session_id:session.id}).eq('id',purchase.id)
    .eq('status','pending').or('stripe_session_id.is.null,stripe_session_id.eq.'+session.id);
  const {data:bound,error:saveError}=await (purchase.payment_livemode===null
    ?binding.is('payment_livemode',null):binding.eq('payment_livemode',livemode)).select('id').maybeSingle();
  if (saveError) throw saveError;
  if (!bound || !session.url || session.status!=='open') throw new RequestError('This checkout has closed. Refresh your profile.',409);
  await requireListingTradeAccess(listingId,buyer.id);
  return {url:session.url};
});
