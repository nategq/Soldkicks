import type Stripe from 'stripe';
import {z} from 'zod';
import {admin,endpoint,RequestError,requireListingTradeAccess,requireMarketplaceAccess,viewer} from '@/lib/server';
import {isOfficialVariantQaBuyer} from '@/lib/official-variant-qa-environment';
import {isolatedOfficialGroupedQa,officialGroupedQaFlow as flow,officialGroupedQaPath} from '@/lib/official-grouped-qa-environment';
import {officialVariantQaStripe} from '@/lib/official-variant-qa-stripe';

const headers={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'};
const sessionId=/^cs_test_[A-Za-z0-9]+$/;
const intentId=/^pi_[A-Za-z0-9]+$/;
const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('start'),listingId:z.uuid(),quantity:z.number().int().min(1).max(10000)}).strict(),
  z.object({action:z.enum(['read','expire']),orderId:z.uuid()}).strict(),
]);
type Order={
  id:string;listing_id:string;buyer_id:string;status:string;is_official:boolean;
  official_grouped_sandbox:boolean;official_preview_auction_id:string|null;payment_livemode:boolean;
  is_dropship:boolean;amount_cents:number;quantity:number;unit_price_cents:number;fee_cents:number;
  stripe_account_id:string|null;checkout_expires_at:string;stripe_session_id:string|null;
  stripe_payment_intent_id:string|null;sneaker_title:string;
};
const orderFields='id,listing_id,buyer_id,status,is_official,official_grouped_sandbox,official_preview_auction_id,payment_livemode,is_dropship,amount_cents,quantity,unit_price_cents,fee_cents,stripe_account_id,checkout_expires_at,stripe_session_id,stripe_payment_intent_id,sneaker_title';
const paidStates=new Set(['awaiting_shipment','shipped','delivered']);
const sameOrigin=(request:Request)=>new URL(request.url).origin;
const metadata=(order:Order)=>({flow,qa_order_id:order.id,qa_listing_id:order.listing_id});
function matchesMetadata(value:Stripe.Metadata|null|undefined,order:Order){
  return value?.flow===flow&&value.qa_order_id===order.id&&value.qa_listing_id===order.listing_id&&
    value.order_id===undefined&&value.official_order_id===undefined;
}
function verifyOrder(order:Order,buyer:string){
  if(order.buyer_id!==buyer||!order.is_official||!order.official_grouped_sandbox||order.official_preview_auction_id||
    order.payment_livemode!==false||order.is_dropship||order.fee_cents!==0||(order.stripe_account_id!==null&&order.stripe_account_id!=='')||
    !z.uuid().safeParse(order.id).success||!z.uuid().safeParse(order.listing_id).success||
    !Number.isSafeInteger(order.quantity)||order.quantity<1||order.quantity>10000||!Number.isSafeInteger(order.unit_price_cents)||
    order.unit_price_cents<500||order.amount_cents!==order.quantity*order.unit_price_cents||order.amount_cents>1_000_000||
    !order.sneaker_title||!Number.isSafeInteger(Date.parse(order.checkout_expires_at))||
    (order.stripe_session_id!==null&&!sessionId.test(order.stripe_session_id)))
    throw new RequestError('This is not an isolated grouped test order.',409);
}
async function verifySession(stripe:Stripe,session:Stripe.Checkout.Session,order:Order){
  if(session.livemode!==false||!sessionId.test(session.id)||session.mode!=='payment'||session.currency!=='usd'||
    session.amount_total!==order.amount_cents||session.amount_subtotal!==order.amount_cents||
    !matchesMetadata(session.metadata,order)||session.client_reference_id!==order.id||
    session.expires_at!==Math.floor(Date.parse(order.checkout_expires_at)/1000)||
    (order.stripe_session_id&&order.stripe_session_id!==session.id)||
    (session.payment_method_types.length!==1||session.payment_method_types[0]!=='card'))
    throw new RequestError('Stripe Checkout does not match the test order.',409);
  const items=await stripe.checkout.sessions.listLineItems(session.id,{limit:2});
  const item=items.data[0];
  if(items.has_more||items.data.length!==1||!item||item.quantity!==order.quantity||item.currency!=='usd'||
    item.price?.currency!=='usd'||item.price.unit_amount!==order.unit_price_cents||
    item.amount_subtotal!==order.amount_cents||item.amount_total!==order.amount_cents||
    item.amount_discount!==0||item.amount_tax!==0)
    throw new RequestError('Stripe line items do not match the reserved size and quantity.',409);
}
async function verifyPayment(stripe:Stripe,session:Stripe.Checkout.Session,order:Order){
  const id=session.payment_intent;
  if(typeof id!=='string'||!intentId.test(id))throw new RequestError('Stripe payment evidence is missing.',409);
  const pi=await stripe.paymentIntents.retrieve(id,{expand:['latest_charge']});
  const charge=pi.latest_charge;
  if(pi.id!==id||pi.livemode!==false||!matchesMetadata(pi.metadata,order)||pi.status!=='succeeded'||
    pi.amount!==order.amount_cents||pi.amount_received!==order.amount_cents||pi.currency!=='usd'||pi.transfer_data||
    pi.on_behalf_of||pi.application_fee_amount!==null||pi.transfer_group||pi.application||!charge||typeof charge==='string'||
    charge.payment_intent!==pi.id||charge.livemode!==false||charge.captured!==true||charge.paid!==true||
    charge.amount_refunded!==0||charge.refunded||charge.disputed||charge.currency!=='usd'||
    charge.amount!==order.amount_cents||charge.amount_captured!==order.amount_cents||
    charge.transfer||charge.transfer_data||charge.transfer_group||charge.source_transfer||charge.on_behalf_of||
    charge.application_fee||charge.application_fee_amount!==null||charge.payment_method_details?.type!=='card')
    throw new RequestError('Stripe could not verify the exact grouped test payment.',409);
  return id;
}
function status(order:Order,value:'pending'|'paid'|'expired',reconciled?:boolean){
  return {status:value,quantity:order.quantity,amountCents:order.amount_cents,...(reconciled===undefined?{}:{reconciled})};
}
const dispatch=endpoint(async request=>{
  const origin=sameOrigin(request);
  const config=isolatedOfficialGroupedQa(process.env,origin);
  if(!config)throw new RequestError('Not found',404);
  const buyer=await viewer();
  if(!buyer?.email_confirmed_at||!isOfficialVariantQaBuyer(buyer.email))
    throw new RequestError('Use a confirmed synthetic SoldKicks Sandbox QA buyer.',403);
  if(!request.headers.get('content-type')?.startsWith('application/json'))
    throw new RequestError('Use a JSON request.',415);
  // This private fixture form has only three small fields.
  const raw=await request.text();
  if(raw.length>1024)throw new RequestError('Invalid request data',400);
  const input=action.parse(JSON.parse(raw));
  const client=admin();
  try {
    if(input.action==='start'){
      await requireMarketplaceAccess(buyer.id,true);
      await requireListingTradeAccess(input.listingId,buyer.id);
      // Verify the expected test Stripe account before claiming any inventory.
      const stripe=await officialVariantQaStripe(config.stripeKey,config.stripeAccount);
      const reserved=await client.rpc('reserve_official_grouped_sandbox_checkout',{
        p_user:buyer.id,p_listing:input.listingId,p_quantity:input.quantity,
      });
      if(reserved.error?.code==='P0001')throw new RequestError('This test size or quantity is unavailable.',409);
      if(reserved.error||!reserved.data)throw new Error('Reservation failed');
      const order=reserved.data as Order;
      verifyOrder(order,buyer.id);
      if(order.quantity!==input.quantity||order.listing_id!==input.listingId||order.status!=='pending'||order.stripe_payment_intent_id)
        throw new RequestError('Test inventory reservation does not match.',409);
      const returnUrl=origin+officialGroupedQaPath+'?order='+order.id;
      const meta=metadata(order);
      const session=order.stripe_session_id?await stripe.checkout.sessions.retrieve(order.stripe_session_id):
        await stripe.checkout.sessions.create({
          mode:'payment',allowed_payment_method_types:['card'],client_reference_id:order.id,
          line_items:[{quantity:order.quantity,price_data:{currency:'usd',unit_amount:order.unit_price_cents,
            product_data:{name:order.sneaker_title}}}],
          shipping_address_collection:{allowed_countries:['US']},
          payment_intent_data:{metadata:meta},metadata:meta,
          expires_at:Math.floor(Date.parse(order.checkout_expires_at)/1000),
          success_url:returnUrl,cancel_url:returnUrl,
        },{idempotencyKey:flow+'_'+order.id});
      await verifySession(stripe,session,order);
      const redirect=session.url?new URL(session.url):null;
      if(!redirect||redirect.origin!=='https://checkout.stripe.com'||redirect.username||redirect.password||
        session.status!=='open'||session.payment_status!=='unpaid')
        throw new RequestError('Test checkout is not open.',409);
      const bound=await client.from('orders').update({stripe_session_id:session.id})
        .eq('id',order.id).eq('buyer_id',buyer.id).eq('listing_id',input.listingId).eq('official_grouped_sandbox',true)
        .eq('payment_livemode',false).eq('status','pending').eq('quantity',order.quantity).eq('amount_cents',order.amount_cents)
        .eq('unit_price_cents',order.unit_price_cents).is('stripe_payment_intent_id',null)
        .or('stripe_session_id.is.null,stripe_session_id.eq.'+session.id).select('id').maybeSingle();
      if(bound.error||!bound.data)throw new Error('Session binding failed');
      return {url:redirect.href,orderId:order.id};
    }

    const found=await client.from('orders').select(orderFields).eq('id',input.orderId).eq('buyer_id',buyer.id)
      .eq('official_grouped_sandbox',true).eq('payment_livemode',false).maybeSingle();
    if(found.error)throw new Error('Order lookup failed');
    if(!found.data)throw new RequestError('Unknown grouped test order.',404);
    const order=found.data as Order;
    verifyOrder(order,buyer.id);
    if(!order.stripe_session_id)throw new RequestError('The test order has no bound Stripe session.',409);
    if(order.status!=='pending'&&!paidStates.has(order.status)&&order.status!=='expired')
      throw new RequestError('This test order is not in a supported state.',409);
    const stripe=await officialVariantQaStripe(config.stripeKey,config.stripeAccount);
    let session=await stripe.checkout.sessions.retrieve(order.stripe_session_id);
    await verifySession(stripe,session,order);
    if(input.action==='expire'&&order.status==='pending'&&session.status==='open'&&session.payment_status==='unpaid'){
      session=await stripe.checkout.sessions.expire(session.id,{}, {idempotencyKey:flow+'_'+order.id+'_expire'});
      await verifySession(stripe,session,order);
    }
    const exact={
      p_order:order.id,p_session:session.id,p_quantity:order.quantity,p_unit_price_cents:order.unit_price_cents,
      p_amount:order.amount_cents,
    };
    if(session.status==='expired'&&session.payment_status==='unpaid'){
      if(paidStates.has(order.status)||order.stripe_payment_intent_id)
        throw new RequestError('Stripe does not match the recorded grouped test payment.',409);
      const result=await client.rpc('expire_official_grouped_sandbox_checkout',exact);
      if(result.error||typeof result.data!=='boolean')throw new Error('Could not confirm expiration');
      return status(order,'expired');
    }
    if(session.status==='complete'&&session.payment_status==='paid'){
      const id=await verifyPayment(stripe,session,order);
      if(order.status==='expired'||(order.stripe_payment_intent_id&&order.stripe_payment_intent_id!==id))
        throw new RequestError('Stripe does not match the recorded grouped test payment.',409);
      if(paidStates.has(order.status)){
        if(order.stripe_payment_intent_id!==id)throw new RequestError('The saved grouped test payment is missing.',409);
        return status(order,'paid',false);
      }
      // Verified Stripe pull, no production webhook, no stored customer address and no notifications.
      const result=await client.rpc('complete_official_grouped_sandbox_checkout',{...exact,p_intent:id,p_shipping:null});
      if(result.error||typeof result.data!=='boolean')throw new Error('Could not confirm test settlement');
      return status(order,'paid',result.data===true);
    }
    if(order.status!=='pending'||session.status!=='open'||session.payment_status!=='unpaid')
      throw new RequestError('The grouped test order and Stripe states do not match.',409);
    return status(order,'pending');
  }catch(error){
    // Never expose Stripe requests, credentials, customer input or database internals.
    if(error instanceof RequestError)throw error;
    throw new RequestError('Grouped test checkout could not be verified. Refresh before retrying.',503);
  }
});

export async function POST(request:Request){
  const origin=sameOrigin(request);
  if(!isolatedOfficialGroupedQa(process.env,origin))return Response.json({error:'Not found'},{status:404,headers});
  if(request.headers.get('origin')!==origin)return Response.json({error:'Invalid request origin'},{status:403,headers});
  const response=await dispatch(request);
  for(const [key,value] of Object.entries(headers))response.headers.set(key,value);
  return response;
}
