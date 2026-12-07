import {assertSellerDirectSandboxOrder,sellerDirectCheckout,sellerDirectPaidIntent,sellerDirectFullRefund,directSandboxEnabled} from './seller-direct-sandbox.mjs';

// No import of the existing SoldKicks Stripe client: all network operations are
// intentionally constructed with the dedicated Sandbox key, not platform live keys.
function sandboxStripe(Stripe,env){
  if(!directSandboxEnabled(env)) throw new Error('Direct checkout Sandbox is disabled');
  return new Stripe(env.SOLDKICKS_CONNECT_SANDBOX_KEY,{maxNetworkRetries:0});
}

function returnUrl(value,origin){
  const url=new URL(value);
  if(url.origin!==origin||url.protocol!=='https:'||url.username||url.password)
    throw new Error('Direct checkout return URL must stay in this Preview');
  return value;
}

export async function createSellerDirectSandboxSession({Stripe,env=process.env,order,title,successUrl,cancelUrl,now=Date.now()}){
  assertSellerDirectSandboxOrder(order,env);
  const stripe=sandboxStripe(Stripe,env);
  const previewHost=env.VERCEL_URL??'';
  if(!/^soldkicks-[a-z0-9-]+\.vercel\.app$/.test(previewHost))
    throw new Error('No allowed SoldKicks Preview host');
  const origin='https://'+previewHost;
  const success_url=returnUrl(successUrl,origin);
  const cancel_url=returnUrl(cancelUrl,origin);
  // Validate reserved order before touching Stripe even for the seller lookup.
  if(order.sellerAccountId!==env.SOLDKICKS_CONNECT_SANDBOX_SELLER||order.status!=='pending'||order.sessionId)
    throw new Error('Expected a new pending Sandbox reservation');
  const expires_at=Math.floor(Date.parse(order.expiresAt)/1000);
  const secondsUntilExpiry=expires_at-Math.floor(now/1000);
  // Stripe allows 30 minutes to 24 hours; leave a minute for transport.
  if(!Number.isSafeInteger(expires_at)||secondsUntilExpiry<31*60||secondsUntilExpiry>86400)
    throw new Error('Sandbox reservation must cover the Stripe Checkout lifetime');
  const account=await stripe.accounts.retrieve(order.sellerAccountId);
  const {checkout,options}=sellerDirectCheckout(order,account,env);
  const session=await stripe.checkout.sessions.create({...checkout,
    success_url,cancel_url,expires_at,shipping_address_collection:{allowed_countries:['US']},
    line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:order.totalCents,
      product_data:{name:title}}}],
  },options);
  let hostedUrl;
  try { hostedUrl=new URL(session.url); } catch { throw new Error('Unexpected Checkout URL'); }
  if(session.livemode!==false||!/^cs_test_[A-Za-z0-9]{4,120}$/.test(session.id??'')||
    hostedUrl.origin!=='https://checkout.stripe.com'||hostedUrl.username||hostedUrl.password)
    throw new Error('Unexpected Checkout session');
  return session; // Persist the ID atomically against the reservation before returning its URL.
}

export function readSellerDirectSandboxEvent({Stripe,env=process.env,rawBody,signature}){
  const secret=env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET??'';
  if(!/^whsec_[A-Za-z0-9]{16,}$/.test(secret)||typeof signature!=='string'||!signature||signature.length>8192||
    typeof rawBody!=='string'||!rawBody||Buffer.byteLength(rawBody,'utf8')>256*1024)
    throw new Error('Missing Sandbox Connect signature inputs');
  const stripe=sandboxStripe(Stripe,env);
  const event=stripe.webhooks.constructEvent(rawBody,signature,secret);
  if(event.livemode!==false||event.account!==env.SOLDKICKS_CONNECT_SANDBOX_SELLER)
    throw new Error('Unexpected seller scope or payment mode');
  return event;
}

export async function retrieveSellerDirectSandboxPayment({Stripe,env=process.env,order,rawBody,signature}){
  assertSellerDirectSandboxOrder(order,env);
  const event=readSellerDirectSandboxEvent({Stripe,env,rawBody,signature});
  if(event.account!==order.sellerAccountId||event.data?.object?.id!==order.sessionId)
    throw new Error('Wrong connected event');
  const stripe=sandboxStripe(Stripe,env);
  const scope={stripeAccount:order.sellerAccountId};
  const session=await stripe.checkout.sessions.retrieve(order.sessionId,{},scope);
  if(typeof session.payment_intent!=='string'||!/^pi_[A-Za-z0-9_]{4,120}$/.test(session.payment_intent))
    throw new Error('Missing direct payment intent');
  const intent=await stripe.paymentIntents.retrieve(session.payment_intent,{},scope);
  const intentId=sellerDirectPaidIntent(order,event,session,intent,env);
  return {session,intentId}; // Caller must still reconcile persisted order atomically.
}

export async function refundSellerDirectSandboxPayment({Stripe,env=process.env,order}){
  const {refund,options}=sellerDirectFullRefund(order,env);
  const stripe=sandboxStripe(Stripe,env);
  return stripe.refunds.create(refund,options);
}

export async function readBoundSellerDirectSandboxSession({Stripe,env=process.env,order}){
  assertSellerDirectSandboxOrder(order,env);
  if(!/^cs_test_[A-Za-z0-9]{4,120}$/.test(order.sessionId??''))
    throw new Error('Missing bound Sandbox Checkout session');
  const stripe=sandboxStripe(Stripe,env);
  const session=await stripe.checkout.sessions.retrieve(order.sessionId,{}, {stripeAccount:order.sellerAccountId});
  if(session.id!==order.sessionId||session.livemode!==false||session.mode!=='payment'||
      session.amount_total!==order.totalCents||session.currency!==order.currency||
      session.metadata?.soldkicks_direct_scope!=='soldkicks_seller_direct_sandbox_v1'||
      session.metadata?.soldkicks_direct_order!==order.id)
    throw new Error('Bound Sandbox Checkout session mismatch');
  return session;
}

const refundIdPattern=/^re_[A-Za-z0-9_]{4,120}$/;
const refundOperationPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const supportedRefundStatus=new Set(['succeeded','pending','failed','canceled']);

function verifiedRefund(refund,order,amount,operation){
  if(!refundIdPattern.test(refund.id??'')||refund.payment_intent!==order.paymentIntentId||
      refund.currency!==order.currency||refund.amount!==amount||
      refund.transfer_reversal!=null||refund.source_transfer_reversal!=null||
      refund.metadata?.soldkicks_direct_order!==order.id||
      refund.metadata?.soldkicks_direct_refund_operation!==operation||
      !supportedRefundStatus.has(refund.status))
    throw new Error('Sandbox refund proof mismatch');
  return refund;
}

export async function createSellerDirectSandboxRefundOperation({Stripe,env=process.env,order,amount,operation,now=Date.now()}){
  const {refund,options}=sellerDirectFullRefund(order,env);
  const expiry=Date.parse(order.expiresAt);
  // Constrain retries to the same fixture lifecycle, strictly less than Stripe's
  // 24h minimum retention even accounting for the original 55-minute session.
  if(!Number.isSafeInteger(amount)||amount<1||amount>order.totalCents||!refundOperationPattern.test(operation)||
      !Number.isFinite(expiry)||now>expiry+22*60*60*1000)
    throw new Error('Refund amount or operation is outside this test lifecycle');
  const stripe=sandboxStripe(Stripe,env);
  const metadata={soldkicks_direct_order:order.id,soldkicks_direct_refund_operation:operation,
    soldkicks_direct_session:order.sessionId,soldkicks_direct_scope:'soldkicks_seller_direct_sandbox_v1'};
  const result=await stripe.refunds.create({...refund,amount,metadata},{...options,
    idempotencyKey:'direct-sandbox-refund-'+order.paymentIntentId+'-'+operation});
  // A pending Stripe operation can later settle. Refresh the exact same object
  // instead of retrying creation under a new key.
  const latest=result.status==='pending'&&refundIdPattern.test(result.id??'')?
    await stripe.refunds.retrieve(result.id,{}, {stripeAccount:order.sellerAccountId}):result;
  return verifiedRefund(latest,order,amount,operation);
}
