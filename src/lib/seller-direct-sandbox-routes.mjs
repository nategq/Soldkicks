import {
  createSellerDirectSandboxSession, createSellerDirectSandboxRefundOperation, readBoundSellerDirectSandboxSession,
  readSellerDirectSandboxEvent, retrieveSellerDirectSandboxPayment,
} from './seller-direct-sandbox-checkout.mjs';
import {directSandboxEnabled} from './seller-direct-sandbox.mjs';

const sessionIdPattern=/^cs_test_[A-Za-z0-9]{4,120}$/;
const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const checkoutEvents=new Set(['checkout.session.completed','checkout.session.expired','checkout.session.async_payment_succeeded']);
const directScope='soldkicks_seller_direct_sandbox_v1';
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const unavailable=()=>json({error:'Sandbox checkout unavailable'},404);

function hostedCheckoutUrl(session){
  if(session.status!=='open'||!session.url)return null;
  try{
    const wallet=new URL(session.url);
    return wallet.origin==='https://checkout.stripe.com'&&!wallet.username&&!wallet.password?wallet.href:null;
  }catch{return null;}
}

function sandboxReady(env){
  return directSandboxEnabled(env)&&idPattern.test(env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_BUYER_ID??'')&&
    /^whsec_[A-Za-z0-9]{16,}$/.test(env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET??'');
}

async function callRpc(makeClient,name,input){
  const {data,error}=await makeClient().rpc('soldkicks_direct_sandbox_'+name,input);
  if(error)throw new Error('Sandbox RPC unavailable');
  return data;
}

export async function handleDirectSandboxCheckout(request,{env,Stripe,client,loadBuyer,listingAllowed}){
  if(!sandboxReady(env))return unavailable();
  const host=env.VERCEL_URL??'';
  const origin='https://'+host;
  if(!/^soldkicks-[a-z0-9-]+\.vercel\.app$/.test(host)||
      request.headers.get('origin')!==origin||new URL(request.url).origin!==origin)
    return json({error:'Open checkout from this SoldKicks Preview'},403);
  try{
    const buyer=await loadBuyer();
    if(!buyer)return json({error:'Sign in to continue'},401);
    if(buyer.id!==env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_BUYER_ID)
      return json({error:'Sandbox checkout is restricted to its test buyer'},403);
    const parsed=await request.json().catch(()=>null);
    if(!parsed||Object.keys(parsed).length!==1||typeof parsed.listingId!=='string'||!idPattern.test(parsed.listingId))
      return json({error:'Provide a test listing ID'},400);
    if(!await listingAllowed(parsed.listingId,buyer.id))return json({error:'Listing unavailable'},409);
    const order=await callRpc(client,'reserve',{p_buyer:buyer.id,p_listing:parsed.listingId,
      p_stripe_account:env.SOLDKICKS_CONNECT_SANDBOX_SELLER});
    if(!order||order.status!=='pending')return json({error:'Test listing unavailable or checkout closed'},409);
    const args={Stripe,env,order};
    const session=order.sessionId?await readBoundSellerDirectSandboxSession(args):
      await createSellerDirectSandboxSession({...args,title:order.title,
        successUrl:origin+'/profile?checkout=complete',cancelUrl:origin+'/profile?checkout=cancelled'});
    const url=hostedCheckoutUrl(session);
    if(!url)return json({error:'This test checkout has closed'},409);
    if(!order.sessionId){
      const bound=await callRpc(client,'bind',{p_order:order.id,p_stripe_account:order.sellerAccountId,p_session:session.id});
      if(bound!==true)return json({error:'This test checkout has closed'},409);
    }
    // Recheck access after creating/resuming and before exposing the payment URL.
    if(!await listingAllowed(parsed.listingId,buyer.id))return json({error:'Listing unavailable'},409);
    return json({url});
  }catch{return json({error:'Sandbox checkout could not start'},503);}
}

export async function handleDirectSandboxWebhook(request,{env,Stripe,client}){
  if(!sandboxReady(env))return unavailable();
  const signature=request.headers.get('stripe-signature');
  if(!signature)return json({error:'Invalid Sandbox Connect signature'},400);
  let rawBody;
  try{
    // Bound memory even for a chunked request missing content-length.
    const reader=request.body?.getReader();
    if(!reader)return json({error:'Invalid Sandbox event body'},400);
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let n=0;
    rawBody='';
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      n+=value.length;
      if(n>256*1024){await reader.cancel();return json({error:'Sandbox event too large'},413);}
      rawBody+=decoder.decode(value,{stream:true});
    }
    rawBody+=decoder.decode();
  }catch{return json({error:'Invalid Sandbox event body'},400);}
  let event;
  try{event=readSellerDirectSandboxEvent({Stripe,env,rawBody,signature});}
  catch{return json({error:'Invalid Sandbox Connect signature or seller'},400);}
  if(!checkoutEvents.has(event.type))return json({received:true});
  const eventSession=event.data?.object;
  if(eventSession?.metadata?.soldkicks_direct_scope!==directScope)return json({received:true});
  if(!sessionIdPattern.test(eventSession.id??''))return json({error:'Incorrect Sandbox session'},400);
  try{
    const order=await callRpc(client,'lookup',{p_session:eventSession.id,p_stripe_account:event.account});
    // A successful Checkout URL is only exposed after binding. Retry a scoped
    // event if its exact order binding is not visible, rather than trusting metadata.
    if(!order)return json({error:'Sandbox order binding not visible'},503);
    if(order.id!==eventSession.metadata.soldkicks_direct_order||order.sessionId!==eventSession.id||
        order.sellerAccountId!==event.account)return json({error:'Sandbox order binding mismatch'},400);
    const bound={p_order:order.id,p_stripe_account:event.account,p_session:eventSession.id};
    if(event.type==='checkout.session.expired'){
      if(order.status!=='pending')return json({received:true});
      const actual=await readBoundSellerDirectSandboxSession({Stripe,env,order});
      if(actual.status!=='expired'||actual.payment_status!=='unpaid'||actual.payment_intent)
        return json({error:'Sandbox session not safely expired'},409);
      const changed=await callRpc(client,'expire',bound);
      if(changed!==true)return json({error:'Sandbox expiry not persisted'},503);
      return json({received:true});
    }
    if(!['paid','pending'].includes(order.status))return json({received:true});
    const {session,intentId}=await retrieveSellerDirectSandboxPayment({Stripe,env,order,rawBody,signature});
    if(order.status==='paid'){
      return order.paymentIntentId===intentId?json({received:true}):json({error:'Sandbox payment binding mismatch'},409);
    }
    const recorded=await callRpc(client,'complete',{...bound,p_intent:intentId,
      p_shipping:session.collected_information?.shipping_details??session.shipping_details??null});
    if(recorded!==true)return json({error:'Sandbox payment not persisted'},503);
    return json({received:true});
  }catch{return json({error:'Could not reconcile Sandbox event'},503);}
}

export async function handleDirectSandboxRefund(request,{env,Stripe,client,loadBuyer}){
  if(!sandboxReady(env)||!env.ADMIN_EMAIL?.trim())return unavailable();
  const host=env.VERCEL_URL??'';
  const origin='https://'+host;
  if(!/^soldkicks-[a-z0-9-]+\.vercel\.app$/.test(host)||
      request.headers.get('origin')!==origin||new URL(request.url).origin!==origin)
    return json({error:'Open refund from this SoldKicks Preview'},403);
  try{
    const actor=await loadBuyer();
    if(!actor?.email_confirmed_at||actor.email?.trim().toLowerCase()!==env.ADMIN_EMAIL.trim().toLowerCase())
      return json({error:'A confirmed SoldKicks Sandbox admin is required'},403);
    const input=await request.json().catch(()=>null);
    if(!input||Object.keys(input).length!==3||typeof input.sessionId!=='string'||!sessionIdPattern.test(input.sessionId)||
      typeof input.operation!=='string'||!idPattern.test(input.operation)||
      !Number.isSafeInteger(input.amount)||input.amount<1)
      return json({error:'Provide a test session, amount in cents and refund operation ID'},400);
    const order=await callRpc(client,'lookup',{p_session:input.sessionId,p_stripe_account:env.SOLDKICKS_CONNECT_SANDBOX_SELLER});
    if(!order||order.sessionId!==input.sessionId||order.status!=='paid'||order.buyerId!==env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_BUYER_ID)
      return json({error:'Fixed-price fixture order not available'},409);
    if(input.amount>order.totalCents)return json({error:'Refund exceeds the test order total'},409);
    const session=await readBoundSellerDirectSandboxSession({Stripe,env,order});
    if(session.status!=='complete'||session.payment_status!=='paid'||session.payment_intent!==order.paymentIntentId)
      return json({error:'Test order payment not verified'},409);
    const result=await createSellerDirectSandboxRefundOperation({Stripe,env,order,amount:input.amount,operation:input.operation});
    const recorded=await callRpc(client,'refund_record',{p_order:order.id,p_stripe_account:order.sellerAccountId,
      p_intent:order.paymentIntentId,p_refund:result.id,p_amount:result.amount,p_status:result.status});
    if(recorded!==true)return json({error:'Failed to record refund: retry with the same operation ID'},503);
    return json({refundId:result.id,amount:result.amount,status:result.status});
  }catch{return json({error:'Refund not confirmed: retry with the same operation ID'},503);}
}
