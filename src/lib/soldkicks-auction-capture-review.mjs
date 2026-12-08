import {pinnedSoldKicksProductionAdmin,soldKicksAdminEmail} from './soldkicks-admin-access.mjs';
import {productionConnectPlatform} from './soldkicks-auction-worker-http.mjs';

const origin='https://soldkicks.com',adminPath='/api/admin/auction-capture-review',pilotPath='/api/seller/auction-capture-review';
const pilotOperatorProfile='f15640dd-29a2-41d7-b095-53af68694072';
const productionDb='https://aloahvgxogdhyflipppr.supabase.co';

export function pilotCaptureOperatorArguments(actor,env=process.env){
 if(env.VERCEL_ENV!=='production'||env.NEXT_PUBLIC_APP_URL!==origin||env.NEXT_PUBLIC_SUPABASE_URL!==productionDb||
  env.SOLDKICKS_DIRECT_AUCTION_PILOT_OPERATOR_REVIEW!=='enabled'||actor?.id!==pilotOperatorProfile||
  pinnedSoldKicksProductionAdmin(env)!==pilotOperatorProfile||
  !actor?.email_confirmed_at||typeof actor.email!=='string'||!actor.email.trim())return null;
 return {p_actor:actor.id,p_email:actor.email};
}
const sellerAccount='acct_1Uk6uMQ6vSdwFPCm';
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const ref=(x,prefix)=>typeof x==='string'&&new RegExp('^'+prefix+'_[A-Za-z0-9]{4,120}$').test(x);
const id=x=>typeof x==='string'?x:x?.id;
const response=(status,state,rest={})=>Response.json({state,...rest},{status,headers:{'Cache-Control':'private, no-store'}});
const goodMoney=x=>Number.isInteger(x)&&x>=50&&x<=1000000;
async function input(request){
 const reader=request.body?.getReader();if(!reader)return null;
 let len=0;const chunks=[];
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;
   len+=value.byteLength;if(len>1024){await reader.cancel();return null;}chunks.push(Buffer.from(value));}
  const object=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!object||typeof object!=='object'||Array.isArray(object)||Object.keys(object).sort().join(',')!=='refundId,roundId'
    ||!uuid.test(object.roundId??'')||!ref(object.refundId,'re'))return null;
  return object;
 }catch{return null;}finally{reader.releaseLock();}
}
export async function handleAuctionCaptureReview(request,{env,viewer,rpc,makeStripe,pilotSeller=false}){
 const url=new URL(request.url);
 if(url.origin!==origin||url.pathname!==(pilotSeller?pilotPath:adminPath)||url.search)return response(404,'unavailable');
 if(pilotSeller?env.SOLDKICKS_DIRECT_AUCTION_PILOT_OPERATOR_REVIEW!=='enabled':
   env.SOLDKICKS_DIRECT_AUCTION_OPERATOR_REVIEW!=='enabled'||!pinnedSoldKicksProductionAdmin(env))
  return response(404,'unavailable');
 try{
  const actor=await viewer();
  let email;
  if(pilotSeller){
   const scope=pilotCaptureOperatorArguments(actor,env);
   if(!scope||await rpc('soldkicks_auction_is_pilot_capture_operator',scope)!==true)return response(404,'unavailable');
   email=scope.p_email;
  }else email=soldKicksAdminEmail(actor,env);
  if(!actor?.id||!email)return response(404,'unavailable');
  const actorArgs={p_actor:actor.id,p_admin_email:email};
  if(request.method==='GET'){
   const rows=await rpc('soldkicks_auction_list_quarantined_captures',actorArgs);
   if(!Array.isArray(rows)||rows.length>25)return response(503,'unavailable');
   return response(200,'ready',{items:rows.filter(x=>x&&uuid.test(x.roundId??'')&&goodMoney(x.grossCents)&&
     typeof x.createdAt==='string'&&Number.isFinite(Date.parse(x.createdAt))&&x.state==='pending')
    .map(x=>({roundId:x.roundId,grossCents:x.grossCents,createdAt:x.createdAt,state:x.state}))});
  }
  if(request.method!=='POST'||request.headers.get('origin')!==origin||
   !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return response(404,'unavailable');
  const body=await input(request);if(!body)return response(400,'invalid_input');
  const roundArgs={...actorArgs,p_round:body.roundId};
  const row=await rpc('soldkicks_auction_read_quarantined_capture',roundArgs);
  if(row?.roundId!==body.roundId||row.sellerAccount!==sellerAccount||
    !ref(row.intentId,'pi')||!uuid.test(row.claimKey??'')||!goodMoney(row.grossCents)||
    row.feeCents!==Math.floor((row.grossCents*7+50)/100)||!['pending','refunded'].includes(row.state))
   return response(409,'manual_review');
  const key=env.SOLDKICKS_DIRECT_AUCTION_OPERATOR_STRIPE_READ_KEY;
  if(!/^rk_live_[A-Za-z0-9]{16,}$/.test(key??'')||[env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,
    env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY,env.SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY].includes(key))
   return response(503,'unavailable');
  const stripe=makeStripe(key),options={stripeAccount:sellerAccount};
  if((await stripe.accounts.retrieve()).id!==productionConnectPlatform)return response(409,'manual_review');
  const pi=await stripe.paymentIntents.retrieve(row.intentId,{expand:['latest_charge']},options);
  const charge=pi?.latest_charge;
  if(pi?.id!==row.intentId||pi.livemode!==true||pi.status!=='succeeded'||pi.currency!=='usd'||
    pi.amount!==row.grossCents||pi.amount_received!==row.grossCents||pi.application_fee_amount!==row.feeCents||
    pi.transfer_data||pi.on_behalf_of||pi.metadata?.soldkicks_auction_round!==row.roundId||
    pi.metadata?.soldkicks_auction_claim!==row.claimKey||!ref(charge?.id,'ch')||id(charge.payment_intent)!==row.intentId||
    charge.livemode!==true||charge.currency!=='usd'||charge.paid!==true||charge.captured!==true||
    charge.disputed!==false||charge.refunded!==true||charge.amount_captured!==row.grossCents||
    charge.amount_refunded!==row.grossCents)return response(409,'manual_review');
  const refunds=await stripe.refunds.list({charge:charge.id,limit:2},options);
  const refund=refunds?.data?.[0];
  if(refunds?.has_more!==false||refunds?.data?.length!==1||refund?.id!==body.refundId||
    refund?.status!=='succeeded'||refund.currency!=='usd'||refund.amount!==row.grossCents||
    id(refund.charge)!==charge.id||id(refund.payment_intent)!==row.intentId)return response(409,'manual_review');
  const result=await rpc('soldkicks_auction_record_quarantined_refund',{...roundArgs,p_evidence:{
    sellerAccount,intentId:row.intentId,chargeId:charge.id,refundId:refund.id,refundCents:refund.amount,
    amountRefundedCents:charge.amount_refunded,currency:'usd',status:'succeeded',livemode:true,
    chargeCaptured:true,chargeDisputed:false,singleFullRefund:true,
  }});
  return result==='recorded'||result==='duplicate'?response(200,result):response(409,'manual_review');
 }catch{return response(503,'unavailable');}
}
