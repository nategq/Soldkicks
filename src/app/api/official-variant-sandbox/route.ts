import type Stripe from 'stripe';
import {z} from 'zod';
import {account,admin,endpoint,RequestError,requireListingTradeAccess,viewer} from '@/lib/server';
import {isolatedOfficialVariantQa,mayViewOfficialVariantQa,isOfficialVariantQaBuyer,officialVariantQaConnection,officialVariantQaFlow as flow,legacyOfficialVariantQaFlow as legacyFlow} from '@/lib/official-variant-qa-environment';
import {officialVariantQaStripe} from '@/lib/official-variant-qa-stripe';

const sessionId=/^cs_test_[A-Za-z0-9]+$/;
const checkoutScope=(request:Request)=>isolatedOfficialVariantQa(process.env,new URL(request.url).origin);

const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('start'),listingId:z.uuid(),quantity:z.number().int().min(1).max(10000)}).strict(),
  z.object({action:z.enum(['read','expire']),orderId:z.uuid()}).strict(),
]);
type Order={
  id:string;listing_id:string;buyer_id:string;status:string;is_official:boolean;
  official_variant_sandbox:boolean;official_preview_auction_id:string|null;payment_livemode:boolean;
  is_dropship:boolean;amount_cents:number;quantity:number;unit_price_cents:number;fee_cents:number;
  stripe_account_id:string;checkout_expires_at:string;stripe_session_id:string|null;sneaker_title:string;
};
function verifyOrder(order:Order,buyer:string){
  if(order.buyer_id!==buyer||!order.is_official||!order.official_variant_sandbox||order.official_preview_auction_id||
    order.payment_livemode!==false||order.is_dropship||order.fee_cents!==0||order.stripe_account_id!==''
    ||!Number.isSafeInteger(order.quantity)||order.quantity<1||!Number.isSafeInteger(order.unit_price_cents)
    ||order.unit_price_cents<500||order.amount_cents!==order.quantity*order.unit_price_cents||order.amount_cents>1_000_000
    ||(order.stripe_session_id!==null&&!sessionId.test(order.stripe_session_id)))
    throw new RequestError('This is not a test variant order.',409);
}
function verifySession(session:Stripe.Checkout.Session,order:Order,allowLegacyVerification=false){
  const version=session.metadata?.flow===flow&&session.metadata?.qa_order_id===order.id&&
    !session.metadata.order_id&&!session.metadata.official_order_id?'current':
    allowLegacyVerification&&session.metadata?.flow===legacyFlow&&session.metadata?.order_id===order.id?'legacy':null;
  if(session.livemode!==false||!sessionId.test(session.id)||session.mode!=='payment'||session.currency!=='usd'||
    session.amount_total!==order.amount_cents||!version||(order.stripe_session_id&&order.stripe_session_id!==session.id))
    throw new RequestError('Stripe Checkout does not match the test order.',409);
  return version;
}
const orderFields='id,listing_id,buyer_id,status,is_official,official_variant_sandbox,official_preview_auction_id,payment_livemode,is_dropship,amount_cents,quantity,unit_price_cents,fee_cents,stripe_account_id,checkout_expires_at,stripe_session_id,sneaker_title';
const paidStates=new Set(['awaiting_shipment','shipped','delivered']);
const dispatch=endpoint(async request=>{
  const config=checkoutScope(request);
  if(!config)throw new RequestError('Not found',404);
  const user=await viewer();
  if(!user?.email_confirmed_at||!isOfficialVariantQaBuyer(user.email))
    throw new RequestError('Use a synthetic SoldKicks Sandbox QA buyer account.',403);
  const buyer=await account();
  const input=action.parse(await request.json());
  const client=admin();
  const orderScope=client.from('orders');
  try{
    const stripe=await officialVariantQaStripe(config.stripeKey,config.stripeAccount);
    if(input.action==='start'){
      await requireListingTradeAccess(input.listingId,buyer.id);
      const result=await client.rpc('reserve_official_variant_sandbox_checkout',{
        p_user:buyer.id,p_listing:input.listingId,p_quantity:input.quantity,
      });
      if(result.error?.code==='P0001')throw new RequestError(result.error.message,409);
      if(result.error||!result.data)throw new Error('Reservation failed');
      const order=result.data as Order;
      verifyOrder(order,buyer.id);
      if(order.quantity!==input.quantity||order.listing_id!==input.listingId||order.status!=='pending')
        throw new RequestError('Test inventory reservation does not match.',409);
      const origin=new URL(request.url).origin;
      const returnUrl=origin+'/official-variant-sandbox?order='+order.id;
      // Do not use order_id or official_order_id: generic checkout webhooks must not see QA orders.
      const meta={flow,qa_order_id:order.id};
      const session=order.stripe_session_id?await stripe.checkout.sessions.retrieve(order.stripe_session_id):
        await stripe.checkout.sessions.create({
          mode:'payment',allowed_payment_method_types:['card'],
          line_items:[{quantity:order.quantity,price_data:{currency:'usd',unit_amount:order.unit_price_cents,
            product_data:{name:order.sneaker_title}}}],
          shipping_address_collection:{allowed_countries:['US']},
          payment_intent_data:{metadata:meta},metadata:meta,
          expires_at:Math.floor(Date.parse(order.checkout_expires_at)/1000),
          success_url:returnUrl,cancel_url:returnUrl,
        },{idempotencyKey:flow+'_'+order.id});
      verifySession(session,order);
      if(!session.url||session.status!=='open'||new URL(session.url).origin!=='https://checkout.stripe.com')
        throw new RequestError('Test checkout is not open.',409);
      const bound=await orderScope.update({stripe_session_id:session.id})
        .eq('id',order.id).eq('buyer_id',buyer.id).eq('official_variant_sandbox',true)
        .eq('payment_livemode',false).eq('status','pending')
        .or('stripe_session_id.is.null,stripe_session_id.eq.'+session.id).select('id').maybeSingle();
      if(bound.error||!bound.data)throw new Error('Session binding failed');
      return {url:session.url,orderId:order.id};
    }
    const found=await orderScope.select(orderFields).eq('id',input.orderId).eq('buyer_id',buyer.id)
      .eq('official_variant_sandbox',true).maybeSingle();
    if(found.error)throw new Error('Order lookup failed');
    if(!found.data)throw new RequestError('Unknown test variant order.',404);
    const order=found.data as Order;
    verifyOrder(order,buyer.id);
    if(!order.stripe_session_id)throw new RequestError('The test checkout has not bound its payment session.',409);
    let session=await stripe.checkout.sessions.retrieve(order.stripe_session_id);
    const version=verifySession(session,order,true);
    if(version==='legacy'&&(input.action!=='read'||(!paidStates.has(order.status)&&order.status!=='expired')))
      throw new RequestError('Verify or expire this earlier test order on its original Sandbox Preview.',409);
    if(input.action==='expire'&&session.status==='open'&&session.payment_status==='unpaid'){
      session=await stripe.checkout.sessions.expire(session.id,{}, {idempotencyKey:flow+'_'+order.id+'_expire'});
      verifySession(session,order);
    }
    if(session.status==='expired'&&session.payment_status==='unpaid'){
      if(order.status==='expired')return {status:'expired',quantity:order.quantity,amountCents:order.amount_cents};
      if(version==='legacy')throw new RequestError('The earlier Sandbox order does not match its Stripe status.',409);
      const updated=await orderScope.update({status:'expired'}).eq('id',order.id)
        .eq('buyer_id',buyer.id).eq('official_variant_sandbox',true).eq('payment_livemode',false)
        .eq('status','pending').eq('stripe_session_id',session.id).select('id').maybeSingle();
      if(updated.error||(!updated.data&&order.status!=='expired'))
        throw new RequestError('Expiration needs another test status check.',409);
      return {status:'expired',quantity:order.quantity,amountCents:order.amount_cents};
    }
    if(session.status!=='complete'||session.payment_status!=='paid'||typeof session.payment_intent!=='string'){
      if(version==='legacy')throw new RequestError('The earlier Sandbox order does not match its Stripe status.',409);
      return {status:'pending',quantity:order.quantity,amountCents:order.amount_cents};
    }
    const pi=await stripe.paymentIntents.retrieve(session.payment_intent,{expand:['latest_charge']});
    const charge=pi.latest_charge;
    const metadataMatches=version==='legacy'
      ?pi.metadata.flow===legacyFlow&&pi.metadata.order_id===order.id
      :pi.metadata.flow===flow&&pi.metadata.qa_order_id===order.id&&!pi.metadata.order_id&&!pi.metadata.official_order_id;
    if(pi.id!==session.payment_intent||pi.livemode!==false||!metadataMatches||pi.status!=='succeeded'||
      pi.amount!==order.amount_cents||pi.amount_received!==order.amount_cents||pi.currency!=='usd'||pi.transfer_data||
      pi.on_behalf_of||pi.application_fee_amount!==null||pi.transfer_group||pi.application||!charge||typeof charge==='string'||
      charge.livemode!==false||charge.captured!==true||charge.paid!==true||charge.amount_refunded!==0||charge.disputed||
      charge.amount_captured!==order.amount_cents||charge.payment_method_details?.type!=='card')
      throw new RequestError('Stripe could not verify the exact test payment.',409);
    if(paidStates.has(order.status)||version==='legacy'){
      // Terminal orders are verified read-only. Never rebind or reconcile an older order from this branch.
      if(!paidStates.has(order.status))
        throw new RequestError('The earlier Sandbox order does not match its Stripe status.',409);
      const saved=await client.from('official_order_details').select('payment_intent_id')
        .eq('order_id',order.id).maybeSingle();
      if(saved.error||saved.data?.payment_intent_id!==pi.id)
        throw new RequestError('Stripe does not match the saved test payment.',409);
      return {status:'paid',quantity:order.quantity,amountCents:order.amount_cents,reconciled:false};
    }
    // Exact-session signed-in reconciliation; deliberately no notification or shipping integration.
    const result=await client.rpc('complete_official_checkout',{
      p_order:order.id,p_session:session.id,p_amount:order.amount_cents,p_intent:pi.id,p_livemode:false,
      p_shipping:null,p_buyer_name:null,p_email:null,p_processing_fee:null,p_refunded:0,
    });
    if(result.error)throw new Error('Unable to reconcile test payment');
    return {status:'paid',quantity:order.quantity,amountCents:order.amount_cents,reconciled:result.data===true};
  }catch(error){
    // Never log Stripe request bodies or customer/source information.
    if(error instanceof RequestError)throw error;
    throw new RequestError('The test checkout could not be verified. Refresh before retrying.',503);
  }
});

export function POST(request:Request){
  const origin=new URL(request.url).origin;
  if(!checkoutScope(request))return Response.json({error:'Not found'},{status:404});
  if(request.headers.get('origin')!==origin)return Response.json({error:'Invalid request origin'},{status:403});
  return dispatch(request);
}

// Optional button on the private QA page: check configuration and account mode without reserving stock.
export async function GET(request:Request){
  const headers={'Cache-Control':'private, no-store'};
  const origin=new URL(request.url).origin;
  const connection=officialVariantQaConnection(process.env,origin);
  if(connection.state==='outside')return Response.json({error:'Not found'},{status:404,headers});
  const header=request.headers.get('origin');
  if((header&&header!==origin)||!['same-origin',null].includes(request.headers.get('sec-fetch-site')))
    return Response.json({error:'Invalid request origin'},{status:403,headers});
  const user=await viewer();
  if(!mayViewOfficialVariantQa(process.env,user?.email,Boolean(user?.email_confirmed_at)))
    return Response.json({error:'Not found'},{status:404,headers});
  if(connection.state==='blocked')return Response.json(connection,{status:409,headers});
  const config=isolatedOfficialVariantQa(process.env,origin);
  if(!config)return Response.json({error:'Not found'},{status:404,headers});
  try{
    await officialVariantQaStripe(config.stripeKey,config.stripeAccount);
    return Response.json({state:'verified'},{headers});
  }catch(error){
    if(error instanceof RequestError&&error.status===409)
      return Response.json({state:'blocked',problems:['Stripe did not confirm the expected test account and mode.']},{status:409,headers});
    return Response.json({state:'unverified',problems:['Could not read the test account. Check its credential permissions; no reservation was made.']},{status:503,headers});
  }
}
