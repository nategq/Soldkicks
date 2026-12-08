import {createHash} from 'node:crypto';
import {hasDedicatedDirectAuctionPilotCredentials,pilotSellerProfile as sellerId,pilotSellerAccount as sellerAccount} from './soldkicks-auction-worker-http.mjs';
import {auctionTerminalDrainScope} from './soldkicks-live-direct-auction-terminal-entry.mjs';

const origin='https://soldkicks.com',path='/api/live/direct-auction/winner-auth';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const stripeId=(x,prefix)=>typeof x==='string'&&new RegExp('^'+prefix+'_[a-zA-Z0-9]{4,120}$').test(x);
const id=x=>typeof x==='string'?x:x?.id??null;
const reply=(state,status=200,x={})=>Response.json({state,...x},{status,
  headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
async function readBody(req){
 const reader=req.body?.getReader();if(!reader)return null;
 const decoder=new TextDecoder('utf-8',{fatal:true});let bytes=0,text='';
 try{
  for(;;){const {value,done}=await reader.read();if(done)break;
   bytes+=value.length;if(bytes>512){await reader.cancel();return null;}text+=decoder.decode(value,{stream:true});}
  const p=JSON.parse(text+decoder.decode());
  return p&&Object.keys(p).sort().join(',')==='action,roomId,roundId'&&
   ['status','start'].includes(p.action)&&uuid(p.roomId)&&uuid(p.roundId)?p:null;
 }catch{return null;}finally{reader.releaseLock();}
}
function config(env){
 const drain=auctionTerminalDrainScope(env);
 const publicKey=env.SOLDKICKS_DIRECT_AUCTION_LIVE_PUBLISHABLE_KEY;
 const writeKey=env.SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH_WRITE_KEY;
 if(env.SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH!=='enabled'||!drain||!hasDedicatedDirectAuctionPilotCredentials(env)||
  !/^pk_live_[A-Za-z0-9]{16,}$/.test(publicKey??'')||!/^rk_live_[A-Za-z0-9]{16,}$/.test(writeKey??'')||
  [drain.key,env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_DIRECT_AUCTION_WORKER_KEY,
   env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY,env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY,
   env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_KEY,env.SOLDKICKS_DIRECT_AUCTION_OPERATOR_STRIPE_READ_KEY,
   env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_READ_KEY].includes(writeKey))return null;
 return {...drain,publicKey,writeKey};
}
export function hasLiveWinnerAuthScope(env){
 return Boolean(env&&config(env));
}
function exactClaim(c,input,user){
 return c?.state==='charging'&&c.roundId===input.roundId&&c.buyerId===user&&c.sellerId===sellerId&&
  c.sellerAccount===sellerAccount&&uuid(c.claimKey)&&stripeId(c.intentId,'pi')&&stripeId(c.customerId,'cus')&&
  stripeId(c.paymentMethodId,'pm')&&Number.isSafeInteger(c.amountCents)&&c.amountCents>=500&&c.amountCents<=1000000&&
  c.feeCents===Math.floor((c.amountCents*7+50)/100);
}
function expected(t,c){
 return t?.id===c.intentId&&t.object==='payment_intent'&&t.livemode===true&&t.currency==='usd'&&
  t.amount===c.amountCents&&t.application_fee_amount===c.feeCents&&t.capture_method==='automatic'&&
  t.confirmation_method==='automatic'&&t.transfer_data==null&&t.transfer_group==null&&t.on_behalf_of==null&&
  id(t.customer)===c.customerId&&Array.isArray(t.payment_method_types)&&t.payment_method_types.join(',')==='card'&&
  t.metadata?.soldkicks_auction_round===c.roundId&&t.metadata?.soldkicks_auction_claim===c.claimKey;
}
function needsSameCardConfirmation(t,c){
 const e=t.last_payment_error,method=id(e?.payment_method),current=id(t.payment_method);
 return t.status==='requires_payment_method'&&t.amount_received===0&&t.amount_capturable===0&&t.next_action==null&&
  (e?.code==='authentication_required'||e?.decline_code==='authentication_required')&&
  (current===c.paymentMethodId||(current===null&&method===c.paymentMethodId))&&
  (method===null||method===c.paymentMethodId);
}
function sdkAction(t,c){
 return t.status==='requires_action'&&t.amount_received===0&&t.amount_capturable===0&&
  id(t.payment_method)===c.paymentMethodId&&t.next_action?.type==='use_stripe_sdk';
}
function sameClaim(x,y){
 return ['roundId','claimKey','buyerId','sellerId','sellerAccount','customerId','paymentMethodId','intentId','amountCents','feeCents','state']
  .every(k=>x[k]===y?.[k]);
}
export async function handleAuctionWinnerAuth(request,{env,viewer,rpc,makeStripe}){
 const cfg=config(env),url=new URL(request.url);
 if(!cfg||url.origin!==origin||url.pathname!==path||url.search||request.method!=='POST'||
  request.headers.get('origin')!==origin||!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))
  return reply('unavailable',404);
 try {
  const p=await readBody(request);
  if(!p)return reply('invalid_request',400);
  const buyer=await viewer();
  if(!uuid(buyer?.id)||!buyer?.email_confirmed_at||buyer.id===sellerId)return reply('unavailable',404);
  const args={p_room:p.roomId,p_round:p.roundId,p_buyer:buyer.id};
  const load=()=>rpc('soldkicks_auction_read_winner_auth_claim',args);
  const c=await load();
  if(!exactClaim(c,p,buyer.id))return reply('unavailable',404);
  const read=makeStripe(cfg.key),opts={stripeAccount:sellerAccount};
  if((await read.accounts.retrieve())?.id!==cfg.platform)return reply('payment_review',409);
  const inspect=()=>read.paymentIntents.retrieve(c.intentId,{},opts);
  let t=await inspect();
  if(!expected(t,c))return reply('payment_review',409);
  if(needsSameCardConfirmation(t,c)){
   if(p.action==='status')return reply('authentication_required');
   const write=makeStripe(cfg.writeKey);
   if((await write.accounts.retrieve())?.id!==cfg.platform)return reply('payment_review',409);
   const key='soldkicks-win-auth-v1-'+createHash('sha256').update(
    [c.roundId,c.claimKey,c.intentId,c.sellerAccount,c.paymentMethodId].join(':')).digest('hex');
   const reservation=await rpc('soldkicks_auction_reserve_winner_auth',{...args,p_claim:c.claimKey,p_intent:c.intentId,p_key:key});
   if(reservation!==true)return reply('payment_review',409);
   // Re-read after the durable reservation. Confirm only the same intent,
   // for the same card, in the same connected account. Never create an intent.
   t=await inspect();
   if(!expected(t,c))return reply('payment_review',409);
   if(needsSameCardConfirmation(t,c)){
    try{
     await write.paymentIntents.confirm(c.intentId,{payment_method:c.paymentMethodId,off_session:false,use_stripe_sdk:true},
      {...opts,idempotencyKey:key});
    }catch{ /* Current authenticated Stripe readback, not a thrown payload, decides next action. */ }
    t=await inspect();
    if(!expected(t,c))return reply('payment_review',409);
   }
  }
  if(!sdkAction(t,c)){
   if(t.status==='succeeded'&&id(t.payment_method)===c.paymentMethodId&&t.amount_received===c.amountCents&&t.amount_capturable===0)
    return reply('awaiting_confirmation');
   if(t.status==='processing'&&id(t.payment_method)===c.paymentMethodId)return reply('awaiting_confirmation');
   return reply('payment_review',409);
  }
  if(p.action==='status')return reply('authentication_required');
  if(!sameClaim(c,await load()))return reply('unavailable',404);
  const secret=t.client_secret, prefix=c.intentId+'_secret_';
  if(typeof secret!=='string'||!secret.startsWith(prefix)||!/^[A-Za-z0-9]{8,160}$/.test(secret.slice(prefix.length)))
   return reply('payment_review',409);
  return reply('authentication_required',200,{clientSecret:secret,publishableKey:cfg.publicKey,stripeAccount:sellerAccount});
 }catch{return reply('unavailable',503);}
}
