import {z} from 'zod';
import {buyerCard} from '@/lib/buyer-card';
import {checkoutPaymentData} from '@/lib/checkout-routing';
import {account,admin,endpoint,origin,RequestError,stripe} from '@/lib/server';

export const POST=endpoint(async request=>{
  const buyer=await account();
  const {listingId,roomId}=z.object({listingId:z.uuid(),roomId:z.uuid().optional()}).strict().parse(await request.json());
  const itemState=await admin().from('sneaker_listings').select('listing_type,live_auto_payment').eq('id',listingId).maybeSingle();
  if(itemState.error)throw itemState.error;
  if(itemState.data?.listing_type==='live_auction'&&itemState.data.live_auto_payment)
    throw new RequestError('This auction uses the saved card for the winning bid. Check your payment status.',409);
  const customer=await buyerCard(buyer);
  if(!customer) throw new RequestError('Add a verified card to check out',409);
  const billing=stripe();
  const client=admin();
  const livemode=process.env.STRIPE_MODE==='live';
  const {data:order,error}=await client.rpc('reserve_manual_market_checkout',{
    p_listing:listingId,p_user:buyer.id,p_room:roomId??null,p_livemode:livemode,
    p_official_enabled:process.env.OFFICIAL_CHECKOUT_ENABLED==='true',
  }).single();
  if (error?.code==='P0001') throw new RequestError(error.message,409);
  if (error || !order) throw error || new Error('Missing order');
  const purchase=order as {id:string;is_official:boolean;is_dropship?:boolean; amount_cents:number;fee_cents:number;stripe_account_id:string;checkout_expires_at:string;stripe_session_id:string|null;sneaker_title:string|null};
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
  const session=purchase.stripe_session_id ? await billing.checkout.sessions.retrieve(purchase.stripe_session_id) :
    await billing.checkout.sessions.create({
      mode:'payment', customer, allowed_payment_method_types:['card'],
      line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:purchase.amount_cents,product_data:{name:title,...(shippingCopy?{description:shippingCopy}:{})}}}],
      shipping_address_collection:{allowed_countries:['US']},
      payment_intent_data:purchase.is_official?checkoutPaymentData(purchase):{
        ...checkoutPaymentData(purchase),metadata:{soldkicks_order_id:purchase.id},
      },
      metadata:{order_id:purchase.id}, expires_at:Math.floor(Date.parse(purchase.checkout_expires_at)/1000),
      success_url:origin()+'/profile?checkout=complete',cancel_url:origin()+'/profile?checkout=cancelled',
    },{idempotencyKey:'order-'+purchase.id});
  if(session.livemode!==livemode || session.metadata?.order_id!==purchase.id) throw new Error('Checkout session mismatch');
  const {error:saveError}=await client.from('orders').update({stripe_session_id:session.id}).eq('id',purchase.id);
  if (saveError) throw saveError;
  if (!session.url || session.status!=='open') throw new RequestError('This checkout has closed. Refresh your profile.',409);
  return {url:session.url};
});
