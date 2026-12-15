import {buildAuctionBuyerSetup} from './soldkicks-direct-auction-buyer-setup.mjs';
import {validShipTo} from './soldkicks-direct-auction-browser-entry.mjs';
import {readDirectAuctionView} from './soldkicks-direct-auction-panel-contract.mjs';
import {isLiveAuctionVerificationRoom} from './soldkicks-live-auction-browser-verification.mjs';

const origin='https://soldkicks.com', ref='aloahvgxogdhyflipppr', platform='acct_1UhWcfL3kS8Xmdg8';
const path='/api/live/direct-auction-multi-seller/room';
const prefix='soldkicks_auction_multi_live_';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'_[A-Za-z0-9_]{4,140}$').test(x);
const cents=n=>Number.isSafeInteger(n)&&n>=500&&n<=1_000_000;
const validTimer=(mode,seconds,increment)=>['sudden_death','anti_snipe'].includes(mode)&&
 [10,15,30,60].includes(seconds)&&[100,200,300,400,500].includes(increment);
const consentVersion='soldkicks-direct-auction-card-v1';
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','Vary':'Origin, Cookie, Sec-Fetch-Site'};
const answer=(state,extra={},status=200)=>Response.json({...extra,state},{status,headers});
const unavailable=()=>answer('unavailable',{},404);

export function liveMultiSellerRoomEnvironment(env){
 return env?.VERCEL_ENV==='production'&&env.NEXT_PUBLIC_APP_URL===origin&&
   env.NEXT_PUBLIC_SUPABASE_URL==='https://'+ref+'.supabase.co';
}
function buyerKey(env){
 if(!liveMultiSellerRoomEnvironment(env)||env.STRIPE_MODE!=='test'||env.SOLDKICKS_MULTI_SELLER_AUCTION_BROWSER!=='approved'||
   env.SOLDKICKS_MULTI_SELLER_AUCTION_ROOM_FENCE!=='installed'||env.SOLDKICKS_MULTI_SELLER_AUCTION_RUNTIME!=='approved'||env.SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT!=='drain')
   return null;
 const key=env.SOLDKICKS_MULTI_SELLER_AUCTION_BUYER_KEY;
 return /^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA??'')&&/^rk_live_[A-Za-z0-9]{16,}$/.test(key??'')&&
   !Object.entries(env).some(([k,v])=>k!=='SOLDKICKS_MULTI_SELLER_AUCTION_BUYER_KEY'&&v===key)?key:null;
}

export function liveAuctionBrowserConfigured(env=process.env){
 return Boolean(buyerKey(env))&&env.SOLDKICKS_MULTI_SELLER_AUCTION_HOLD_CLEANUP==='approved';
}

async function browserAttested(rpc,env){
 const a=await rpc(prefix+'assert_scope',{p_platform:platform,p_purpose:'browser'});
 return a?.state==='multi_seller_runtime_verified'&&a.databaseRef===ref&&a.purpose==='browser'&&
   a.deploymentSha===env.VERCEL_GIT_COMMIT_SHA;
}

async function readBody(req){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??'')||!req.body)return null;
 const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 try{
   let raw='',size=0;
   for(;;){const {done,value}=await reader.read();if(done)break;
     size+=value.length;if(size>2048){await reader.cancel();return null;}raw+=decoder.decode(value,{stream:true});}
   const x=JSON.parse(raw+decoder.decode());
   const fields=Object.keys(x??{}).sort().join(',');
   if(!x||!uuid(x.roomId))return null;
   if(x.action==='prepare'&&fields==='action,listingId,openingCents,roomId'&&uuid(x.listingId)&&cents(x.openingCents))return x;
   if(x.action==='prepare'&&fields==='action,durationSeconds,incrementCents,listingId,openingCents,roomId,timerMode'&&
     uuid(x.listingId)&&cents(x.openingCents)&&validTimer(x.timerMode,x.durationSeconds,x.incrementCents))return x;
   if(!uuid(x.roundId))return null;
   if(x.action==='max_bid'&&fields==='action,bidId,maxCents,roomId,roundId'&&uuid(x.bidId)&&cents(x.maxCents))return x;
   if(['cancel','start','verify'].includes(x.action)&&fields==='action,roomId,roundId')return x;
   if(x.action==='setup'&&fields==='action,consentVersion,roomId,roundId'&&x.consentVersion===consentVersion)return x;
   if(x.action==='shipping'&&fields==='action,address,roomId,roundId'&&validShipTo(x.address))return x;
   if(x.action==='bid'&&fields==='action,amountCents,bidId,roomId,roundId'&&uuid(x.bidId)&&cents(x.amountCents))return x;
   return null;
 }catch{return null;}finally{reader.releaseLock();}
}
function publicView(x,roomId,enhancedBidding){
 const timed=validTimer(x.timerMode,x.durationSeconds,x.incrementCents);
 const failed=x.role==='seller'&&(
   x.state==='closed'&&x.sellerPaymentFailure==='relist_pending'||
   x.state==='idle'&&x.sellerPaymentFailure==='relist_ready')?x.sellerPaymentFailure:null;
 const base={roomId,role:x.role,testMode:false,payments:true,
   ...(failed?{sellerPaymentFailure:failed}:{}),
   ...(enhancedBidding?{enhancedBidding:true}:{}),
   lots:x.role==='seller'&&Array.isArray(x.lots)?x.lots.slice(0,20).filter(y=>uuid(y?.id)&&typeof y.label==='string'&&
     y.label.length>0&&y.label.length<=140).map(y=>({id:y.id,label:y.label})):[]};
 if(x.state==='idle'&&x.roundId===null)return {...base,state:'idle',canBid:false,readyToBid:false};
 const v=readDirectAuctionView(x,roomId);
 if(!v||!uuid(x.listingId))return null;
 return {...base,roundId:v.roundId,state:v.state,nextCents:v.nextCents,listingId:x.listingId,
   ...(timed?{timerMode:x.timerMode,durationSeconds:x.durationSeconds,incrementCents:x.incrementCents,
     ...(cents(x.currentCents)?{currentCents:x.currentCents}:{})}:{}),
   ...(typeof x.listingLabel==='string'&&x.listingLabel.length<=140?{listingLabel:x.listingLabel}:{}),
   ...(x.role==='seller'?{readyCount:v.readyCount??0,requiredCount:1}:{
     ...(x.winnerSeat===true&&v.state==='settling'?{winnerSeat:true}:{}),
     ...(v.state==='paid'&&uuid(x.orderId)?{orderId:x.orderId}:{}),
     cardReady:v.cardReady===true,shippingReady:v.shippingReady===true,
     ...(timed&&cents(x.yourMaxCents)?{yourMaxCents:x.yourMaxCents}:{}),
     ...(timed&&x.leading===true?{leading:true}:{})}),
   startsAt:Number.isFinite(v.start)?new Date(v.start).toISOString():null,serverNow:new Date(v.clock).toISOString(),
   endsAt:Number.isFinite(v.end)?new Date(v.end).toISOString():null,
   canBid:x.role==='buyer'&&v.canBid&&['preparing','open'].includes(v.state),readyToBid:x.role==='buyer'&&v.readyToBid};
}

async function eligible(stripe,account,seller){
 const [p,a]=await Promise.all([stripe.accounts.retrieve(null),stripe.accounts.retrieve(account)]);
 return p?.id===platform&&p.livemode!==false&&a?.id===account&&a.livemode!==false&&
   a.type==='standard'&&a.country==='US'&&a.charges_enabled===true&&a.payouts_enabled===true&&a.details_submitted===true&&
   a.controller?.stripe_dashboard?.type==='full'&&a.controller?.fees?.payer==='account'&&
   a.controller?.losses?.payments==='stripe'&&a.controller?.requirement_collection==='stripe'&&
   a.metadata?.profile_id===seller&&a.metadata?.soldkicks_direct_scope==='soldkicks_live_direct_marketplace_v1'&&
   a.capabilities?.card_payments==='active'&&a.capabilities?.transfers==='active'&&
   a.requirements?.disabled_reason===null&&['currently_due','past_due','pending_verification'].every(k=>
     Array.isArray(a.requirements[k])&&a.requirements[k].length===0);
}
/** @param {{env:NodeJS.ProcessEnv,user:{id:string,email_confirmed_at?:string|null,is_anonymous?:boolean}|null,rpc:(name:string,args:Record<string,unknown>)=>Promise<any>,makeStripe:(key:string)=>any}} ports */
export async function verifiedIndependentLiveHost({env,user,rpc,makeStripe}){
 const key=buyerKey(env);
 if(!key||env.SOLDKICKS_MULTI_SELLER_AUCTION_HOLD_CLEANUP!=='approved'||!uuid(user?.id)||!user.email_confirmed_at||user.is_anonymous!==false)return false;
 try{
   if(!await browserAttested(rpc,env))return false;
   const b=await rpc('soldkicks_auction_read_multi_seller_binding',{p_actor:user.id});
   if(b?.sellerId!==user.id||b.kind!=='independent'||b.scope!=='soldkicks_live_direct_marketplace_v1'||b.tradeAllowed!==true||
     !id(b.accountId,'acct')||b.accountId===platform||!await eligible(makeStripe(key),b.accountId,b.sellerId))return false;
   return await rpc('soldkicks_auction_record_multi_seller_eligibility',{p_actor:b.sellerId,p_account:b.accountId,p_eligible:true})===true;
 }catch{return false;}
}

async function cardAction({x,row,actor,stripe,rpc}){
 const db=(p_op,p_value={})=>rpc(prefix+'browser_setup',{p_room:x.roomId,p_round:x.roundId,p_buyer:actor,p_op,p_value});
 const good=y=>y?.accountId===row.accountId&&y.roomId===x.roomId&&y.roundId===x.roundId&&y.buyerId===actor&&
   uuid(y.consentId)&&id(y.customerId,'cus')?y:null;
 const get=async()=>good(await db('get'));
 if(x.action==='shipping')return answer(good(await db('shipping',x.address))?'saved':'pending');
 const opts={stripeAccount:row.accountId};
 const tag='soldkicks_independent_auction_live_buyer';
 const metadata={[tag]:actor,soldkicks_independent_auction_round:x.roundId};
 async function validCustomer(customerId){
   const c=await stripe.customers.retrieve(customerId,{},opts);
   return c?.id===customerId&&c.livemode===true&&!c.deleted&&Object.keys(metadata).every(k=>c.metadata?.[k]===metadata[k]);
 }
 const setup=buildAuctionBuyerSetup({
   lifecycle:{mode:'live',origin,authorize:async a=>a.buyerId===actor&&a.roomId===x.roomId&&a.roundId===x.roundId},
   store:{scope:'production-private-live',get,async reserve(a){
     const old=await get();if(old)return old;
     const c=await stripe.customers.create({metadata},{...opts,idempotencyKey:'sk-multi-live-auction-customer-v1-'+x.roundId+'-'+actor});
     if(!id(c?.id,'cus')||c.livemode!==true||Object.keys(metadata).some(k=>c.metadata?.[k]!==metadata[k]))return null;
     return good(await db('reserve',{customerId:c.id,version:a.consentVersion}));
   },
   bindSession:async(a,sessionId)=>Boolean(good(await db('bind',{consentId:a.consentId,sessionId}))),
   markReady:async(a,s)=>Boolean(good(await db('ready',{consentId:a.consentId,sessionId:s.sessionId,setupId:s.setupIntentId,methodId:s.paymentMethodId})))},
   provider:{async createSetupSession(p,context){
     if(context.stripeAccount!==opts.stripeAccount||!await validCustomer(p.customer))throw Error('Card account mismatch');
     return {stripeAccount:opts.stripeAccount,session:await stripe.checkout.sessions.create(p,{...opts,idempotencyKey:context.idempotencyKey})};
   },async readSession(session,context){
     if(context.stripeAccount!==opts.stripeAccount)throw Error('Card account mismatch');
     const result=await stripe.checkout.sessions.retrieve(session,context.expand?{expand:context.expand}:{},opts);
     const customer=typeof result?.customer==='string'?result.customer:result?.customer?.id;
     if(!id(customer,'cus')||!await validCustomer(customer))throw Error('Card customer mismatch');
     return {stripeAccount:opts.stripeAccount,session:result};
   }},
 });
 const input={roomId:x.roomId,roundId:x.roundId,buyerId:actor};
 const result=x.action==='setup'?await setup.start({...input,consentVersion:x.consentVersion}):await setup.verify(input);
 return result.state==='setup'?answer('setup',{url:result.url}):answer(result.state);
}

/** @param {{env?:NodeJS.ProcessEnv,viewer?:()=>Promise<{id:string,emailVerified:boolean,isAnonymous:boolean}|null>,rpc?:(name:string,args:Record<string,unknown>)=>Promise<any>,makeStripe?:(key:string)=>any}} [ports] */
export function buildMultiSellerLiveBrowser({env=process.env,viewer,rpc,makeStripe}={}){
 const key=buyerKey(env);
 async function actor(roomId){
   if(!key||!uuid(roomId)||isLiveAuctionVerificationRoom(roomId)||typeof viewer!=='function'||typeof rpc!=='function'||typeof makeStripe!=='function')return null;
   const who=await viewer();
   if(!uuid(who?.id)||who.emailVerified!==true||who.isAnonymous!==false||!await browserAttested(rpc,env))return null;
   const row=await rpc(prefix+'browser_actor',{p_room:roomId,p_actor:who.id});
   if(row?.roomId!==roomId||!uuid(row.sellerId)||!id(row.accountId,'acct')||row.accountId===platform||
     row.role!==(row.sellerId===who.id?'seller':'buyer'))return null;
   const view=publicView(row,roomId,env.SOLDKICKS_MULTI_SELLER_AUCTION_PHASE2==='enabled'&&row.enhancedBidding===true);
   return view?{id:who.id,row,view}:null;
 }
 return {async view(roomId){try{return (await actor(roomId))?.view??null;}catch{return null;}},async handle(req){
   if(!key||!['GET','POST'].includes(req.method))return unavailable();
   const u=new URL(req.url),incoming=req.headers.get('origin');
   if(u.origin!==origin||u.pathname!==path||(incoming!==null&&incoming!==origin)||
     ![null,'same-origin'].includes(req.headers.get('sec-fetch-site')))return unavailable();
   try{
     if(req.method==='GET'){
       if([...u.searchParams.keys()].join(',')!=='roomId')return unavailable();
       const a=await actor(u.searchParams.get('roomId'));
       return a?Response.json(a.view,{headers}):unavailable();
     }
     if(incoming!==origin||u.search)return unavailable();
     const x=await readBody(req);if(!x)return unavailable();
     const a=await actor(x.roomId);if(!a||a.row.roomLive!==true||x.action!=='prepare'&&a.row.roundId!==x.roundId)return unavailable();
     const where={p_room:x.roomId,p_actor:a.id};
     if(a.row.role==='seller'){
       if(x.action==='cancel'&&['preparing','closed'].includes(a.view.state)&&
         await rpc(prefix+'browser_cancel',{...where,p_round:x.roundId})===true)
         return answer('canceled',{roomId:x.roomId,roundId:x.roundId});
       if(!['prepare','start'].includes(x.action))return unavailable();
       if(x.action==='prepare'&&x.timerMode&&!a.view.enhancedBidding)return unavailable();
       const stripe=makeStripe(key);
       if(!await eligible(stripe,a.row.accountId,a.row.sellerId)||
         await rpc('soldkicks_auction_record_multi_seller_eligibility',{p_actor:a.id,p_account:a.row.accountId,p_eligible:true})!==true)
         return unavailable();
       if(x.action==='prepare'){
         const args={...where,p_listing:x.listingId,p_opening:x.openingCents};
         const prepare=x.timerMode
           ?await rpc(prefix+'browser_prepare_v2',{...args,p_timer_mode:x.timerMode,p_duration_seconds:x.durationSeconds,p_increment_cents:x.incrementCents})
           :await rpc(prefix+'browser_prepare',args);
         return prepare?.roomId===x.roomId&&uuid(prepare.roundId)&&prepare.state==='preparing'
           ?answer('preparing',{roomId:x.roomId,roundId:prepare.roundId}):unavailable();
       }
       if(a.view.state==='open')return answer('open',{roomId:x.roomId,roundId:x.roundId});
       if(a.view.state!=='preparing'||env.SOLDKICKS_MULTI_SELLER_AUCTION_HOLD_CLEANUP!=='approved')return unavailable();
       if(a.view.readyCount<1)return answer('awaiting_buyers',{roomId:x.roomId,roundId:x.roundId});
       return await rpc(prefix+'publish',{...where,p_round:x.roundId})===true
         ?answer('open',{roomId:x.roomId,roundId:x.roundId}):unavailable();
     }
     if(x.action==='bid'||x.action==='max_bid'){
       if(x.action==='max_bid'&&(!a.view.enhancedBidding||!a.view.timerMode))return unavailable();
       if(!a.view.readyToBid||a.view.state!=='open'||!a.view.canBid)return answer('verification_pending');
       const args={p_round:x.roundId,p_buyer:a.id,p_bid:x.bidId,p_cents:x.action==='max_bid'?x.maxCents:x.amountCents};
       const accepted=x.action==='max_bid'?await rpc(prefix+'write_bid_v2',{...args,p_max:true}):await rpc(prefix+'write_bid',args);
       return accepted===true
         ?answer('accepted'):answer('conflict',{},409);
     }
     if(a.view.state!=='preparing'||!a.view.canBid||!['setup','verify','shipping'].includes(x.action))return unavailable();
     const stripe=makeStripe(key);
     if(!await eligible(stripe,a.row.accountId,a.row.sellerId))return unavailable();
     return await cardAction({x,row:a.row,actor:a.id,stripe,rpc});
   }catch{return answer('pending',{},503);}
 }};
}
