import {runMultiSellerSandboxBuyerAction} from './soldkicks-multi-seller-auction-sandbox-browser-payments.mjs';
import {readMultiSellerAuctionSandboxScope} from './soldkicks-multi-seller-auction-sandbox-transport.mjs';
import {readDirectAuctionView} from './soldkicks-direct-auction-panel-contract.mjs';

const path='/api/live/direct-auction-sandbox/room';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','Vary':'Origin, Cookie, Sec-Fetch-Site'};
const absent=()=>Response.json({state:'unavailable'},{status:404,headers});
const validCents=n=>Number.isSafeInteger(n)&&n>=500&&n<=1000000;
const validTimer=(mode,seconds,increment)=>['sudden_death','anti_snipe'].includes(mode)&&
 [10,15,30,60].includes(seconds)&&[100,200,300,400,500].includes(increment);

export function readMultiSellerSandboxBrowserScope(env){
  const scope=readMultiSellerAuctionSandboxScope(env);
  if(!scope||env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER!=='rehearsal')return null;
  // Do not expose or initialize the existing key in this browser adapter.
  return {origin:scope.origin,platform:scope.platform};
}

async function body(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return null;
 const reader=request.body?.getReader();if(!reader)return null;
 const decoder=new TextDecoder('utf-8',{fatal:true});
 try{
   let raw='',size=0;
   for(;;){const {done,value}=await reader.read();if(done)break;
     size+=value.byteLength;if(size>1024){await reader.cancel();return null;}raw+=decoder.decode(value,{stream:true});}
   const x=JSON.parse(raw+decoder.decode());
   const fields=Object.keys(x??{}).sort().join(',');
   if(!x||!uuid(x.roomId))return null;
   if(x.action==='prepare'&&fields==='action,listingId,openingCents,roomId'&&uuid(x.listingId)&&validCents(x.openingCents))return x;
   if(x.action==='prepare'&&fields==='action,durationSeconds,incrementCents,listingId,openingCents,roomId,timerMode'&&
     uuid(x.listingId)&&validCents(x.openingCents)&&validTimer(x.timerMode,x.durationSeconds,x.incrementCents))return x;
   if(x.action==='max_bid'&&fields==='action,bidId,maxCents,roomId,roundId'&&[x.roundId,x.bidId].every(uuid)&&validCents(x.maxCents))return x;
   if(['cancel','start','verify','close_empty','settle_due'].includes(x.action)&&fields==='action,roomId,roundId'&&uuid(x.roundId))return x;
   if(x.action==='setup'&&fields==='action,consentVersion,roomId,roundId'&&uuid(x.roundId)&&x.consentVersion==='soldkicks-direct-auction-card-v1')return x;
   if(x.action==='shipping'&&fields==='action,address,roomId,roundId'&&uuid(x.roundId))return x;
   if(x.action==='bid'&&fields==='action,amountCents,bidId,roomId,roundId'&&[x.roundId,x.bidId].every(uuid)&&Number.isSafeInteger(x.amountCents)&&x.amountCents>=50&&x.amountCents<=1000000)return x;
   return null;
 }catch{return null;}finally{reader.releaseLock();}
}

function snapshot(x,roomId,payments){
 if(x?.roomId!==roomId||!['seller','buyer'].includes(x.role))return null;
 const lots=x.role==='seller'&&Array.isArray(x.lots)?x.lots.slice(0,20).filter(y=>uuid(y?.id)&&typeof y.label==='string'&&
   y.label.length>0&&y.label.length<=140).map(y=>({id:y.id,label:y.label})):[];
 const cap=x.enhancedBidding===true?{enhancedBidding:true}:{};
 const timer=cap.enhancedBidding&&validTimer(x.timerMode,x.durationSeconds,x.incrementCents)
   ?{timerMode:x.timerMode,durationSeconds:x.durationSeconds,incrementCents:x.incrementCents,
     ...(validCents(x.currentCents)?{currentCents:x.currentCents}:{})}:{};
 if(x.state==='idle'&&!x.roundId)return {role:x.role,roomId,state:'idle',lots,testMode:true,canBid:false,readyToBid:false,payments,...cap};
 const v=readDirectAuctionView(x,roomId);
 if(!v)return null;
 return {role:x.role,roomId,roundId:v.roundId,state:v.state,nextCents:v.nextCents,...cap,...timer,
   ...(x.role==='seller'&&Number.isInteger(v.readyCount)&&v.readyCount>=0&&v.readyCount<=2?{readyCount:v.readyCount}:{}),
   ...(x.role==='buyer'?{cardReady:v.cardReady===true,shippingReady:v.shippingReady===true,
     ...(timer.timerMode&&validCents(x.yourMaxCents)?{yourMaxCents:x.yourMaxCents}:{}),
     ...(timer.timerMode&&x.leading===true?{leading:true}:{})}:{}),
   startsAt:Number.isFinite(v.start)?new Date(v.start).toISOString():null,serverNow:new Date(v.clock).toISOString(),
   endsAt:Number.isFinite(v.end)?new Date(v.end).toISOString():null,lots,testMode:true,payments,
   canBid:payments&&x.role==='buyer'&&v.canBid,readyToBid:payments&&x.role==='buyer'&&v.readyToBid};
}

/** @param {{env?:NodeJS.ProcessEnv,viewer?:()=>Promise<{id:string,emailVerified:boolean,isAnonymous:boolean}|null>,
 * makeStripe?:(key:string)=>unknown,settleDueRound?:(roomId:string,roundId:string)=>Promise<boolean>,rpc?:(name:string,args:Record<string,unknown>)=>Promise<unknown>}} [ports] */
export function buildMultiSellerSandboxBrowser({env=process.env,viewer,rpc,makeStripe,settleDueRound}={}){
 const scope=readMultiSellerSandboxBrowserScope(env);
 const payments=env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS==='rehearsal'&&typeof makeStripe==='function';
 async function actor(roomId){
   if(!scope||!uuid(roomId)||typeof viewer!=='function'||typeof rpc!=='function')return null;
   try{
     const who=await viewer();
     if(!uuid(who?.id)||who.emailVerified!==true||who.isAnonymous!==false)return null;
     const args={p_platform:scope.platform,p_origin:scope.origin,p_room:roomId,p_actor:who.id};
     const read=snapshot(await rpc('soldkicks_auction_multi_test_browser_actor',args),roomId,payments);
     return read?{args,read}:null;
   }catch{return null;}
 }
 return {async view(roomId){return (await actor(roomId))?.read??null;},async handle(request){
   if(!scope||!['GET','POST'].includes(request.method))return absent();
   const u=new URL(request.url),origin=request.headers.get('origin');
   if(u.origin!==scope.origin||u.pathname!==path||(origin&&origin!==scope.origin)||
      ![null,'same-origin'].includes(request.headers.get('sec-fetch-site')))return absent();
   if(request.method==='GET'){
     if([...u.searchParams.keys()].join(',')!=='roomId')return absent();
     const x=await actor(u.searchParams.get('roomId'));
     return x?Response.json(x.read,{headers}):absent();
   }
   if(origin!==scope.origin||u.search)return absent();
   const x=await body(request);if(!x)return absent();
   const who=await actor(x.roomId);
   if(!who)return absent();
   try{
     if(['setup','verify','shipping','bid','max_bid'].includes(x.action)){
       if(x.action==='max_bid'&&(!who.read.enhancedBidding||!who.read.timerMode))return absent();
       if(!payments||who.read.role!=='buyer'||who.read.roundId!==x.roundId||who.read.canBid!==true)return absent();
       const r=await runMultiSellerSandboxBuyerAction({env,rpc,makeStripe,actor:who.args.p_actor,args:who.args,body:x});
       if(r?.state==='setup'&&x.action==='setup'&&typeof r.url==='string')return Response.json(r,{headers});
       if(['ready','pending','not_ready','saved','accepted','verification_pending','verification_required','not_a_raise','conflict','review'].includes(r?.state))
         return Response.json({state:r.state},{headers});
       return absent();
     }
     if(x.action==='settle_due'){
       if(!payments||who.read.state!=='settling'||who.read.roundId!==x.roundId||
          !(Date.parse(who.read.serverNow)>=Date.parse(who.read.endsAt))||typeof settleDueRound!=='function')return absent();
       const settled=await settleDueRound(x.roomId,x.roundId);
       return Response.json({state:settled?'settlement_checked':'pending'},{status:settled?200:503,headers});
     }
     if(x.action==='close_empty'){
       if(!payments||who.read.role!=='seller'||who.read.roundId!==x.roundId||
          !['settling','closed'].includes(who.read.state))return absent();
       const state=await rpc('soldkicks_auction_multi_test_close_empty_round',{...who.args,p_round:x.roundId});
       return ['closed','closed_entry_review'].includes(state)?Response.json({state},{headers}):absent();
     }
     if(who.read.role!=='seller'||x.action==='start'&&(!payments||who.read.state!=='preparing'||who.read.roundId!==x.roundId))return absent();
     const args={...who.args,p_action:x.action,p_round:x.roundId??null,p_listing:x.listingId??null,p_opening:x.openingCents??null};
     if(x.action==='prepare'&&x.timerMode&&!who.read.enhancedBidding)return absent();
     const enhanced=x.action==='prepare'?Boolean(x.timerMode):Boolean(who.read.timerMode);
     const draft=enhanced
       ?await rpc('soldkicks_auction_multi_test_browser_draft_enhanced',{...args,p_timer_mode:x.timerMode??null,
          p_duration_seconds:x.durationSeconds??null,p_increment_cents:x.incrementCents??null})
       :await rpc('soldkicks_auction_multi_test_browser_draft',args);
     if(draft?.roomId!==x.roomId||!uuid(draft.roundId)||
        (x.action==='start'&&(!['open','awaiting_buyers','preparation_expired'].includes(draft.state)||draft.roundId!==x.roundId))||
        (x.action==='prepare'&&!['preparing','existing_preparation'].includes(draft.state))||
        (x.action==='cancel'&&(draft.state!=='canceled'||draft.roundId!==x.roundId)))return absent();
     return Response.json({state:draft.state,roomId:draft.roomId,roundId:draft.roundId,testMode:true,canBid:false},{headers});
   }catch{return absent();}
 }};
}
