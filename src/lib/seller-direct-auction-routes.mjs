import {directSandboxEnabled} from './seller-direct-sandbox.mjs';
import {submitFundedAuctionBid,captureFundedAuctionWinner,settleFundedAuctionWinner} from './seller-direct-auction-orchestration.mjs';
import {isMatchedUncapturedAuctionIntent} from './seller-direct-auction-sandbox.mjs';

const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const intentId=/^pi_[A-Za-z0-9_]{4,120}$/;
const tag='soldkicks_direct_auction_sandbox_v1';
const resp=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const off=()=>resp({error:'Sandbox auction unavailable'},404);
const pending=()=>resp({state:'reconcile',award:false},202);

function ready(env){
  return directSandboxEnabled(env)&&env.VERCEL_GIT_COMMIT_REF==='soldkicks-direct-connect-qa'&&
    env.SOLDKICKS_DIRECT_AUCTION_SANDBOX==='enabled'&&
    /^whsec_[A-Za-z0-9]{16,}$/.test(env.SOLDKICKS_DIRECT_AUCTION_SANDBOX_WEBHOOK_SECRET??'')&&
    env.SOLDKICKS_DIRECT_AUCTION_SANDBOX_WEBHOOK_SECRET!==env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET;
}
function originAllowed(req,env){
  const host=env.VERCEL_URL??'';
  const origin='https://'+host;
  return /^soldkicks-[a-z0-9-]+\.vercel\.app$/.test(host)&&
    new URL(req.url).origin===origin&&req.headers.get('origin')===origin;
}

async function readBody(req,max){
  const reader=req.body?.getReader();
  if(!reader)throw Error('Missing body');
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let n=0, body='';
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    n+=value.length;
    if(n>max){await reader.cancel();throw Error('Body too large');}
    body+=decoder.decode(value,{stream:true});
  }
  return body+decoder.decode();
}

function sandboxKit({env,Stripe,client},actorId){
  const stripe=new Stripe(env.SOLDKICKS_CONNECT_SANDBOX_KEY,{maxNetworkRetries:0});
  const sellerAccountId=env.SOLDKICKS_CONNECT_SANDBOX_SELLER;
  const scope={stripeAccount:sellerAccountId};
  const rpc=async (op,extra={})=>{
    const {data,error}=await client().rpc('soldkicks_auction_sandbox_dispatch',{op,arg:{...extra,sellerAccountId,actorId}});
    if(error)throw Error('Sandbox auction repository unavailable');
    return data;
  };
  const scoped=(method,args,opts)=>{
    if(opts?.stripeAccount!==sellerAccountId)throw Error('Cross-account Stripe request blocked');
    return stripe.paymentIntents[method](...args,opts);
  };
  const provider={
    create:(p,o)=>scoped('create',[p],o),
    confirm:(i,p,o)=>scoped('confirm',[i,p],o),
    retrieve:(i,o)=>scoped('retrieve',[i,{}],o),
    capture:(i,p,o)=>scoped('capture',[i,p],o),
    cancel:(i,o)=>scoped('cancel',[i,{}],o),
  };
  return {stripe,sellerAccountId,scope,rpc,provider,repo:{
    reserve:bid=>rpc('reserve',{roundId:bid.auctionId,bidId:bid.id,amountCents:bid.amountCents}),
    bindIntent:(bidId,intentId)=>rpc('bind',{bidId,intentId}),
    finalizeAuthorization:x=>rpc('finalize',x),
    claimWinner:roundId=>rpc('claim',{roundId}),
    recordCaptureSubmitted:x=>rpc('capture_submitted',x),
    reconcileWinner:x=>rpc('settle',x),
  }};
}

async function drainReleases(roundId,{rpc,provider,scope},env){
  const list=await rpc('release_list',{roundId});
  if(!Array.isArray(list))return null;
  let released=0;
  for(const bid of list){
    try{
      const before=await provider.retrieve(bid.intentId,scope);
      if(!isMatchedUncapturedAuctionIntent({bid,intent:before,env}))continue;
      const after=before.status==='canceled'?before:
        await provider.cancel(bid.intentId,{...scope,idempotencyKey:'sk-auction-release-'+bid.id});
      if(after.status!=='canceled'||!isMatchedUncapturedAuctionIntent({bid,intent:after,env}))continue;
      if(await rpc('release_done',{roundId,bidId:bid.id,intentId:bid.intentId})===true)released++;
    }catch{ /* Leave uncertain releases durably queued; never award or report them as released. */ }
  }
  return {released,checked:list.length};
}

export async function handleDirectSandboxAuction(request,deps){
  const {env}=deps;
  if(!ready(env))return off();
  if(!originAllowed(request,env))return resp({error:'Open this SoldKicks payment Preview'},403);
  try {
    const actor=await deps.loadViewer();
    if(!actor?.email_confirmed_at||!id.test(actor.id??''))return resp({error:'Sign in to the Sandbox'},401);
    const req=JSON.parse(await readBody(request,4096));
    const shapes={bid:['amountCents','bidId','roundId','type'],close:['roundId','type'],cancel:['roundId','type'],
      capture:['roundId','type'],release:['roundId','type'],restart_status:['roundId','type']};
    const keys=Object.keys(req??{}).sort();
    if(!Object.hasOwn(shapes,req?.type)||keys.join(',')!==shapes[req.type].join(',')||!id.test(req?.roundId??''))
      return resp({error:'Invalid Sandbox auction operation'},400);
    if(req.type==='bid'&&(!id.test(req.bidId??'')||!Number.isInteger(req.amountCents)||req.amountCents<50||req.amountCents>1000000))
      return resp({error:'Invalid Sandbox bid'},400);
    const kit=sandboxKit(deps,actor.id);
    const {stripe,sellerAccountId,scope,rpc}=kit;
    if(req.type==='bid'){
      const fixture=await rpc('fixture',{roundId:req.roundId});
      if(!fixture)return resp({error:'Not enrolled for this Sandbox auction'},403);
      const [account,paymentMethod]=await Promise.all([stripe.accounts.retrieve(sellerAccountId),
        stripe.paymentMethods.retrieve(fixture.paymentMethodId,{},scope)]);
      const bid={id:req.bidId,auctionId:req.roundId,bidderId:actor.id,amountCents:req.amountCents,
        paymentMethodId:fixture.paymentMethodId,stripeCustomerId:fixture.customerId,sellerAccountId,currency:'usd',
        livemode:false,isOfficial:false};
      const out=await submitFundedAuctionBid({bid,account,paymentMethod,env,...kit});
      return resp(out,out.state==='accepted'?200:out.state==='reconcile'?202:409);
    }
    if(req.type==='close'||req.type==='cancel'){
      const closed=await rpc('close',{roundId:req.roundId,cancel:req.type==='cancel'});
      return closed?resp(closed):resp({error:'Round cannot be closed by this account'},409);
    }
    if(req.type==='capture'){
      // Reject actors who do not own the fixture before hitting the provider.
      const actorState=await rpc('restart',{roundId:req.roundId});
      if(!actorState)return resp({error:'Seller fixture not authorized'},403);
      const account=await stripe.accounts.retrieve(sellerAccountId);
      return resp(await captureFundedAuctionWinner({roundId:req.roundId,account,env,...kit}),202);
    }
    if(req.type==='release'){
      const result=await drainReleases(req.roundId,kit,env);
      return result?resp(result):resp({error:'Seller fixture not authorized'},403);
    }
    const result=await rpc('restart',{roundId:req.roundId});
    return result?resp(result):resp({error:'Seller fixture not authorized'},403);
  }catch{return pending();}
}

export async function handleDirectSandboxAuctionWebhook(request,deps){
  const {env}=deps;
  if(!ready(env))return off();
  const signed=request.headers.get('stripe-signature');
  if(!signed||signed.length>8192)return resp({error:'Invalid Sandbox auction signature'},400);
  const kit=sandboxKit(deps);
  let event;
  try {
    event=kit.stripe.webhooks.constructEvent(await readBody(request,256*1024),signed,
      env.SOLDKICKS_DIRECT_AUCTION_SANDBOX_WEBHOOK_SECRET);
  }catch{return resp({error:'Invalid Sandbox auction event'},400);}
  if(event.account!==kit.sellerAccountId||event.livemode!==false)return resp({error:'Wrong seller or mode'},400);
  if(!['payment_intent.succeeded','payment_intent.canceled'].includes(event.type))return resp({received:true});
  const object=event.data?.object;
  const meta=object?.metadata;
  if(meta?.sk_scope!==tag)return resp({received:true});
  if(!id.test(meta.sk_auction??'')||!id.test(meta.sk_bid??'')||!intentId.test(object.id??''))
    return resp({error:'Invalid auction marker'},400);
  try{
    const claim=await kit.rpc('claim_event',{roundId:meta.sk_auction,bidId:meta.sk_bid,intentId:object.id});
    if(!claim)return resp({received:true});
    const intent=await kit.provider.retrieve(object.id,kit.scope);
    const result=await settleFundedAuctionWinner({claim,verifiedEvent:event,intent,env,repo:kit.repo});
    if(result.state==='reconcile')return resp({received:false},503);
    return resp({received:true,state:result.state});
  }catch{return resp({received:false},503);}
}
