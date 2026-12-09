// Deliberately not mounted in Next. A reviewed multi-seller runtime DB
// attestation and dedicated credentials are required; no pilot RPC fallback.
import {createHash,timingSafeEqual} from 'node:crypto';
import {buildMultiSellerAuctionPaymentRouting} from './soldkicks-multi-seller-auction-payment-routing.mjs';
import {processMappedAuctionTick} from './soldkicks-live-direct-auction-pipeline.mjs';
import {buildAuctionSettlementStore} from './soldkicks-live-direct-auction-settlement-store.mjs';
import {isDefinitiveAuctionDecline,reconcileAuctionTerminal} from './soldkicks-live-direct-auction-timer-worker.mjs';
import {productionConnectPlatform as platform} from './soldkicks-auction-worker-http.mjs';

const origin='https://soldkicks.com',ref='aloahvgxogdhyflipppr';
const workerPath='/api/internal/auction-multi-seller-worker', webhookPath='/api/webhooks/stripe-auction-multi-seller';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest();
const answer=(status,state)=>Response.json({state},{status,headers:{'Cache-Control':'private, no-store'}});
const leaderId=account=>typeof account==='string'&&/^acct_[A-Za-z0-9]{4,120}$/.test(account)&&account!==platform;
const workOps=new Set(['read_exact_room_round','acquire_mapped_round','reserve_provider_lane','bind_provider_intent']);

function scope(env,purpose){
  if(env?.VERCEL_ENV!=='production'||env.NEXT_PUBLIC_APP_URL!==origin||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://'+ref+'.supabase.co'||env.STRIPE_MODE!=='test'||
    env.SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT!=='drain')return null;
  const write=env.SOLDKICKS_MULTI_SELLER_AUCTION_WORKER_KEY,read=env.SOLDKICKS_MULTI_SELLER_AUCTION_RECONCILE_KEY;
  const bearer=env.SOLDKICKS_MULTI_SELLER_AUCTION_WORKER_SECRET,sign=env.SOLDKICKS_MULTI_SELLER_AUCTION_WEBHOOK_SECRET;
  const prior=[env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY,
    env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_KEY,env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY,
    env.SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY,env.SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH_WRITE_KEY,
    env.SOLDKICKS_DIRECT_AUCTION_OPERATOR_STRIPE_READ_KEY,env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_READ_KEY];
  const scopedKey=k=>/^rk_live_[A-Za-z0-9]{16,}$/.test(k??'')&&!prior.includes(k);
  if(!scopedKey(read)||read===write||!/^whsec_[A-Za-z0-9]{16,}$/.test(sign??'')||
    [env.STRIPE_WEBHOOK_SECRET,env.STRIPE_LIVE_WEBHOOK_SECRET,env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_SECRET,
      env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_WEBHOOK_SECRET,env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_WEBHOOK_SECRET].includes(sign))
    return null;
  // Incident stop: refuse new provider writes, allow authenticated terminal
  // processing of in-flight intents even after revoking the worker key.
  if(purpose==='worker'&&(env.SOLDKICKS_MULTI_SELLER_AUCTION_RUNTIME!=='approved'||!scopedKey(write)||
    !/^[A-Za-z0-9_-]{32,160}$/.test(bearer??'')||
    [env.CRON_SECRET,env.SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET,env.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET].includes(bearer)))
    return null;
  return {write,read,bearer,sign};
}
function exactRequest(request,path){
  const url=new URL(request.url);
  return request.method==='POST'&&url.origin===origin&&url.pathname===path&&!url.search&&
    !['origin','cookie','sec-fetch-site'].some(h=>request.headers.has(h));
}
async function choices(request){
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return null;
  const reader=request.body?.getReader();if(!reader)return null;
  const decoder=new TextDecoder('utf-8',{fatal:true});let n=0,raw='';
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;
      n+=value.length;if(n>1024){await reader.cancel();return null;}raw+=decoder.decode(value,{stream:true});}
    const p=JSON.parse(raw+decoder.decode());
    return p&&Object.keys(p).sort().join(',')==='roomId,roundId'&&[p.roomId,p.roundId].every(uuid)?p:null;
  }catch{return null;}finally{reader.releaseLock();}
}
const runtime=(rpc,op,args)=>rpc('soldkicks_auction_multi_seller_runtime_'+op,args);
async function attest(rpc,purpose){
  const result=await runtime(rpc,'assert_scope',{p_platform:platform,p_purpose:purpose});
  return result?.state==='multi_seller_runtime_verified'&&result.databaseRef===ref&&result.purpose===purpose;
}
async function authoritativePlatform(stripe){
  if((await stripe.accounts.retrieve(null))?.id!==platform)throw Error('Stripe platform mismatch');
}
function compose(rpc,readStripe){
  return buildMultiSellerAuctionPaymentRouting({rpc,readStripe,async readLiveAccount(account){
    await authoritativePlatform(readStripe);
    return {livemode:true,platformAccountId:platform,account:await readStripe.accounts.retrieve(account)};
  }});
}
function currentIntent(i,claim,id){
  const metadata=i?.metadata;
  return i?.object==='payment_intent'&&i.id===id&&i.livemode===true&&
    i.amount===claim.amountCents&&i.application_fee_amount===claim.feeCents&&i.currency==='usd'&&
    i.capture_method==='automatic'&&i.customer===claim.customerId&&i.transfer_data==null&&
    i.transfer_group==null&&i.on_behalf_of==null&&metadata?.soldkicks_auction_round===claim.roundId&&
    metadata?.soldkicks_auction_claim===claim.claimKey&&metadata.sk_auction_verification==null;
}

export async function multiSellerLiveWorker(request,{env,rpc,makeStripe}){
  const cfg=scope(env,'worker');
  if(!cfg||!exactRequest(request,workerPath)||
    !timingSafeEqual(hash(request.headers.get('authorization')??''),hash('Bearer '+cfg.bearer)))
    return answer(404,'unavailable');
  try{
    const ids=await choices(request);if(!ids)return answer(400,'invalid_request');
    if(!await attest(rpc,'worker'))return answer(404,'unavailable');
    const readStripe=makeStripe(cfg.read),writeStripe=makeStripe(cfg.write);
    await Promise.all([authoritativePlatform(readStripe),authoritativePlatform(writeStripe)]);
    const routing=compose(rpc,readStripe);
    const loc={p_room:ids.roomId,p_round:ids.roundId};
    async function mapping(){
      const f=await rpc('soldkicks_auction_read_multi_seller_round',loc);
      if(f?.roomId!==ids.roomId||f.roundId!==ids.roundId||f.immutable!==true||f.kind!=='independent'||
        !uuid(f.sellerId)||!leaderId(f.accountId))throw Error('Auction round not frozen');
      return f;
    }
    const frozen=await mapping();
    const account=frozen.accountId,opts={stripeAccount:account};
    let claimKey;
    const frozenClaim=async key=>{
      const c=await rpc('soldkicks_auction_read_multi_seller_claim',{p_round:ids.roundId,p_claim:key});
      return c?.roundId===ids.roundId&&c.roomId===ids.roomId&&c.claimKey===key&&
        c.sellerId===frozen.sellerId&&c.sellerAccount===account?c:null;
    };
    async function scopedRpc(name,args){
      const prefix='soldkicks_auction_';
      const op=name.slice(prefix.length);
      if(!name.startsWith(prefix)||args.p_round!==ids.roundId||
        (args.p_room!==undefined&&args.p_room!==ids.roomId))throw Error('Auction request out of scope');
      if(op==='read_exact_claim'){
        if(!uuid(args.p_claim)||claimKey!==args.p_claim)return null;
        return frozenClaim(claimKey);
      }
      if(!workOps.has(op))throw Error('Unexpected auction RPC');
      if(args.p_claim!==undefined&&(args.p_claim!==claimKey||!await frozenClaim(claimKey)))return false;
      const r=await runtime(rpc,op,args);
      if(op==='read_exact_room_round')return r?.roomId===ids.roomId&&r.roundId===ids.roundId&&
        r.sellerId===frozen.sellerId&&r.sellerAccount===account?r:null;
      if(op==='acquire_mapped_round'&&r?.roundId===ids.roundId&&uuid(r.claimKey))claimKey=r.claimKey;
      return r;
    }
    function verifyAccount(p){
      if(p?.stripeAccount!==account)throw Error('Auction Stripe account mismatch');
    }
    async function observe(pi,p){
      verifyAccount(p);
      const c=await frozenClaim(claimKey);
      if(c?.intentId!==pi)throw Error('Auction Intent not bound');
      const i=await readStripe.paymentIntents.retrieve(pi,{},opts);
      if(!currentIntent(i,c,pi))throw Error('Auction Intent mismatch');
      return {stripeAccount:account,intent:i};
    }
    const provider={
      async createIntent(params,p){
        verifyAccount(p);
        const route=await routing.routeNewWinnerAttempt({...ids,claimKey});
        if(route.state!=='routed'||route.accountOptions.stripeAccount!==account||params.confirm!==false||
          params.metadata?.soldkicks_auction_round!==ids.roundId||params.metadata?.soldkicks_auction_claim!==claimKey||
          params.customer!==route.claim.customerId||params.payment_method!==route.claim.paymentMethodId||
          params.amount!==route.claim.amountCents||params.application_fee_amount!==route.claim.feeCents)
          throw Error('Auction charge eligibility changed');
        return {stripeAccount:account,intent:await writeStripe.paymentIntents.create(params,{...opts,idempotencyKey:p.idempotencyKey})};
      },
      retrieveIntent:observe,
      async confirmIntent(pi,params,p){
        verifyAccount(p);
        const route=await routing.routeBoundWinnerIntent({...ids,claimKey,forConfirmation:true});
        if(route.state!=='routed'||route.intentId!==pi||route.accountOptions.stripeAccount!==account)
          throw Error('Auction charge eligibility changed');
        return {stripeAccount:account,intent:await writeStripe.paymentIntents.confirm(pi,params,{...opts,idempotencyKey:p.idempotencyKey})};
      },
      async cancelDefinitiveDecline(pi,c,p){
        const before=await observe(pi,p);
        const current=await frozenClaim(claimKey);
        if(c.intentId!==null&&c.intentId!==pi||c.claimKey!==claimKey||!current||!isDefinitiveAuctionDecline(before.intent,current))
          return before;
        // Canceling an exact, zero-capture definitive decline does not admit a
        // new charge. It remains possible after seller eligibility is withdrawn.
        return {stripeAccount:account,intent:await writeStripe.paymentIntents.cancel(pi,{}, {...opts,idempotencyKey:p.idempotencyKey})};
      },
    };
    const result=await processMappedAuctionTick(ids,{serviceRpc:scopedRpc,settlementStore:buildAuctionSettlementStore(scopedRpc),provider});
    return answer(['provider_or_store_pending','review'].includes(result.state)?503:200,result.state);
  }catch{return answer(503,'review');}
}

export async function multiSellerLiveWebhook(request,{env,rpc,makeStripe}){
  const cfg=scope(env,'settlement');
  if(!cfg||!exactRequest(request,webhookPath))return answer(404,'unavailable');
  try{
    if(!await attest(rpc,'settlement'))return answer(404,'unavailable');
    const readStripe=makeStripe(cfg.read);
    const routing=compose(rpc,readStripe);
    const proof=await routing.buildTerminalVerifier(cfg.sign)(request);
    if(proof?.ignored)return answer(200,'received');
    if(proof?.unverified)return answer(503,'retry');
    if(!proof)return answer(400,'unverified');
    const charge=proof.charge;
    if(charge&&(charge.disputed!==false||charge.refunded!==false||charge.amount_refunded!==0||
      charge.transfer!=null||charge.transfer_data!=null||charge.transfer_group!=null||charge.on_behalf_of!=null||
      charge.payment_method_details?.type!=='card'||
      (proof.type==='payment_intent.canceled'&&(charge.status!=='failed'||charge.paid!==false))))
      return answer(503,'retry');
    const result=await reconcileAuctionTerminal(request,{
      verifySignedEvent:async()=>proof,
      store:{
        readFrozenClaim:(round,claim)=>rpc('soldkicks_auction_read_multi_seller_claim',{p_round:round,p_claim:claim}),
        async commitVerifiedTerminal({claim,eventId,intentId,action}){
          // Server-side terminal RPC must atomically fence the frozen mapping
          // again and dedupe the captured order or zero-capture result.
          return runtime(rpc,'consume_verified_terminal',{p_round:claim.roundId,p_claim:claim.claimKey,
            p_event:eventId,p_intent:intentId,p_action:action});
        },
      },
    });
    return ['applied','duplicate','quarantined'].includes(result.state)?answer(200,result.state):answer(503,'retry');
  }catch{return answer(503,'retry');}
}
