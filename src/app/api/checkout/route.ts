import {z} from 'zod';
import {account,admin,endpoint,origin,RequestError,stripe} from '@/lib/server';

export const POST=endpoint(async request=>{
  const buyer=await account();
  const {listingId,roomId}=z.object({listingId:z.uuid(),roomId:z.uuid().optional()}).parse(await request.json());
  const billing=stripe();
  const client=admin();
  const {data:order,error}=await client.rpc('reserve_checkout',{p_listing:listingId,p_user:buyer.id,p_room:roomId??null}).single();
  if (error?.code==='P0001') throw new RequestError(error.message,409);
  if (error || !order) throw error || new Error('Missing order');
  const purchase=order as {id:string; amount_cents:number;fee_cents:number;stripe_account_id:string;checkout_expires_at:string;stripe_session_id:string|null};
  const {data:item,error:lookupError}=await client.from('sneaker_listings').select('brand,model_name').eq('id',listingId).single();
  if (lookupError) throw lookupError;
  const session=purchase.stripe_session_id ? await billing.checkout.sessions.retrieve(purchase.stripe_session_id) :
    await billing.checkout.sessions.create({
      mode:'payment', allowed_payment_method_types:['card'],
      line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:purchase.amount_cents,product_data:{name:item.brand+' '+item.model_name}}}],
      shipping_address_collection:{allowed_countries:['US']},
      payment_intent_data:{application_fee_amount:purchase.fee_cents,transfer_data:{destination:purchase.stripe_account_id}},
      metadata:{order_id:purchase.id}, expires_at:Math.floor(Date.parse(purchase.checkout_expires_at)/1000),
      success_url:origin()+'/profile?checkout=complete',cancel_url:origin()+'/profile?checkout=cancelled',
    },{idempotencyKey:'order-'+purchase.id});
  const {error:saveError}=await client.from('orders').update({stripe_session_id:session.id}).eq('id',purchase.id);
  if (saveError) throw saveError;
  if (!session.url || session.status!=='open') throw new RequestError('This checkout has closed. Refresh your profile.',409);
  return {url:session.url};
});
