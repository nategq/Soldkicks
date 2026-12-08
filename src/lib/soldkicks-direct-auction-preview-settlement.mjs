// Isolated server transport. The provider mode and identities never come
// from a scheduler payload or a Stripe event.
import {createHash,timingSafeEqual} from 'node:crypto';
import {readAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';
import {buildAuctionSettlementStore} from './soldkicks-live-direct-auction-settlement-store.mjs';
import {processMappedAuctionTick} from './soldkicks-live-direct-auction-pipeline.mjs';
import {buildAuctionStripeEventVerifier} from './soldkicks-live-direct-auction-stripe-event.mjs';
import {reconcileAuctionTerminal} from './soldkicks-live-direct-auction-timer-worker.mjs';

const roomPath='/api/internal/auction-preview-worker';
const eventPath='/api/webhooks/stripe-auction-preview-winner';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash=value=>createHash('sha256').update(value).digest();
const answer=(status,state)=>Response.json({state},{status,headers:{'Cache-Control':'private, no-store'}});
function requestOnScope(request,scope,path){
  if(!scope||request.method!=='POST')return false;
  const url=new URL(request.url);
  if(url.origin!==scope.origin||url.pathname!==path)return false;
  if(!url.search)return true;
  // Vercel's documented automation transport for Stripe delivers one
  // protection query parameter. It never replaces Stripe signature verification.
  const query=[...url.searchParams.entries()];
  return path===eventPath&&query.length===1&&query[0][0]==='x-vercel-protection-bypass'&&
    /^[A-Za-z0-9_-]{12,180}$/.test(query[0][1]);
}
async function proveDatabase(scope,rpc){
  const p=await rpc('soldkicks_auction_preview_assert_scope',{
    p_host:scope.hostId,p_account:scope.sellerAccountId,p_buyers:scope.buyerIds,
  });
  return p?.state==='sandbox_verified'&&p?.databaseRef==='uorfkmptxsgwdkezacyc';
}
const storeOps=new Set(['read_exact_claim','reserve_provider_lane','bind_provider_intent','read_exact_room_round',
  'acquire_mapped_round','consume_verified_terminal','release_paid_room']);
function sandboxStoreRpc(rpc){
  return (name,args)=>{
    const op=name.slice('soldkicks_auction_'.length);
    if(!name.startsWith('soldkicks_auction_')||!storeOps.has(op))throw Error('Unknown Sandbox auction operation');
    return rpc('soldkicks_auction_preview_'+op,args);
  };
}
function bindClaim(store,scope){
  return async (...args)=>{
    const c=await store.readFrozenClaim(...args);
    return c?.sellerId===scope.hostId&&c.sellerAccount===scope.sellerAccountId&&
      scope.buyerIds.includes(c.buyerId)?c:null;
  };
}
async function exactStripe(stripe,scope){
  const a=await stripe.accounts.retrieve();
  if(a?.id!==scope.platformAccountId)throw Error('Stripe Sandbox platform mismatch');
}
async function proveSeller(stripe,scope){
  await exactStripe(stripe,scope);
  const a=await stripe.accounts.retrieve(scope.sellerAccountId);
  if(a?.id!==scope.sellerAccountId||a.type!=='standard'||a.charges_enabled!==true||
    a.payouts_enabled!==true||a.capabilities?.card_payments!=='active')
    throw Error('Stripe Sandbox seller unavailable');
}

export async function runDirectAuctionPreviewWorker(request,{env,makeStripe,rpc}){
  const scope=readAuctionPreviewScope(env),secret=env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_WORKER_SECRET;
  if(!requestOnScope(request,scope,roomPath)||typeof secret!=='string'||secret.length<32||
    [env.CRON_SECRET,env.SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET].includes(secret)||
    !timingSafeEqual(hash(request.headers.get('authorization')??''),hash('Bearer '+secret)))
    return answer(404,'unavailable');
  try{
    if(!request.headers.get('content-type')?.startsWith('application/json'))return answer(400,'invalid_request');
    const reader=request.body?.getReader();
    if(!reader)return answer(400,'invalid_request');
    const decoder=new TextDecoder('utf-8',{fatal:true});let size=0,text='';
    for(;;){const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>1024){await reader.cancel();return answer(400,'invalid_request');}
      text+=decoder.decode(value,{stream:true});}
    const ids=JSON.parse(text+decoder.decode());
    if(!ids||Object.keys(ids).sort().join(',')!=='roomId,roundId'||![ids.roomId,ids.roundId].every(x=>typeof x==='string'&&uuid.test(x)))
      return answer(400,'invalid_request');
    if(!await proveDatabase(scope,rpc))return answer(404,'unavailable');
    const db=sandboxStoreRpc(rpc),store=buildAuctionSettlementStore(db);
    const stripe=makeStripe(scope.stripeKey);
    // Prove the Stripe account before acquiring or mutating an auction claim.
    await proveSeller(stripe,scope);
    async function intent(fn,args,opts){
      if(opts?.stripeAccount!==scope.sellerAccountId)throw Error('Stripe Sandbox seller mismatch');
      if(fn==='retrieve')await exactStripe(stripe,scope);else await proveSeller(stripe,scope);
      const value=await stripe.paymentIntents[fn](...args,{stripeAccount:scope.sellerAccountId,
        ...(fn==='retrieve'?{}:{idempotencyKey:opts.idempotencyKey})});
      if(value?.livemode!==false)throw Error('Stripe Sandbox mode mismatch');
      return {intent:value,stripeAccount:scope.sellerAccountId};
    }
    const provider={
      createIntent:(p,o)=>intent('create',[p],o),
      retrieveIntent:(i,o)=>intent('retrieve',[i,{}],o),
      confirmIntent:(i,p,o)=>intent('confirm',[i,p],o),
    };
    const scopedRpc=async (name,args)=>{
      const r=await db(name,args);
      if(name==='soldkicks_auction_read_exact_room_round'&&
        !(r?.sellerId===scope.hostId&&r.sellerAccount===scope.sellerAccountId))return null;
      if(name==='soldkicks_auction_read_exact_claim'&&
        !(r?.sellerId===scope.hostId&&r.sellerAccount===scope.sellerAccountId&&scope.buyerIds.includes(r.buyerId)))return null;
      return r;
    };
    const result=await processMappedAuctionTick(ids,{serviceRpc:scopedRpc,settlementStore:store,provider,expectedLivemode:false});
    return answer(['provider_or_store_pending','review'].includes(result.state)?503:200,result.state);
  }catch{return answer(503,'review');}
}

export async function receiveDirectAuctionPreviewTerminal(request,{env,makeStripe,rpc}){
  const scope=readAuctionPreviewScope(env),secret=env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_WEBHOOK_SECRET;
  if(!requestOnScope(request,scope,eventPath)||!/^whsec_[A-Za-z0-9]{16,}$/.test(secret??'')||
    [env.STRIPE_WEBHOOK_SECRET,env.STRIPE_LIVE_WEBHOOK_SECRET,env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_SECRET,
     env.SOLDKICKS_SINGLE_WINNER_WEBHOOK_SECRET].includes(secret))return answer(404,'unavailable');
  try{
    if(!await proveDatabase(scope,rpc))return answer(404,'unavailable');
    const db=sandboxStoreRpc(rpc),stripe=makeStripe(scope.stripeKey),store=buildAuctionSettlementStore(db),readFrozenClaim=bindClaim(store,scope);
    const verify=buildAuctionStripeEventVerifier({
      stripe:{webhooks:stripe.webhooks,paymentIntents:{async retrieve(...args){
        await exactStripe(stripe,scope);
        return stripe.paymentIntents.retrieve(...args);
      }}},signingSecret:secret,platformAccountId:scope.platformAccountId,expectedLivemode:false,
      readFrozenClaim,allowSignedIgnore:true,
    });
    const evidence=await verify(request);
    if(evidence?.ignored)return answer(200,'received');
    if(evidence?.unverified)return answer(503,'retry');
    if(!evidence)return answer(400,'unverified');
    const c=evidence.charge;
    if(c&&(c.disputed!==false||c.refunded!==false||c.amount_refunded!==0||
      c.transfer!=null||c.transfer_data!=null||c.on_behalf_of!=null||c.transfer_group!=null||
      c.payment_method_details?.type!=='card'||
      (evidence.type==='payment_intent.canceled'&&(c.paid!==false||c.status!=='failed'))))
      return answer(503,'retry');
    const result=await reconcileAuctionTerminal(request,{
      expectedLivemode:false,verifySignedEvent:async()=>evidence,
      store:{...store,readFrozenClaim,async commitVerifiedTerminal({claim,eventId,intentId,action}){
        const out=await db('soldkicks_auction_consume_verified_terminal',{p_round:claim.roundId,p_claim:claim.claimKey,
          p_event:eventId,p_intent:intentId,p_action:action});
        if(action==='paid_order'&&['applied','duplicate'].includes(out)){
          const release=await db('soldkicks_auction_release_paid_room',{p_round:claim.roundId});
          if(!['applied','duplicate'].includes(release))return 'review';
        }
        return out;
      }},
    });
    if(result.state==='applied'||result.state==='duplicate')return answer(200,'received');
  }catch{/* No proof or credentials in the returned response. */}
  return answer(503,'retry');
}
