// Dedicated production transport. A reviewed multi-seller runtime DB
// attestation and dedicated credentials are required; no pilot RPC fallback.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {buildMultiSellerAuctionPaymentRouting} from './soldkicks-multi-seller-auction-payment-routing.mjs';
import {processMappedAuctionTick} from './soldkicks-live-direct-auction-pipeline.mjs';
import {buildAuctionSettlementStore} from './soldkicks-live-direct-auction-settlement-store.mjs';
import {isDefinitiveAuctionDecline,reconcileAuctionTerminal} from './soldkicks-live-direct-auction-timer-worker.mjs';
import {readSignedAuctionStripeEvent} from './soldkicks-live-direct-auction-stripe-event.mjs';
import {productionConnectPlatform as platform} from './soldkicks-auction-worker-http.mjs';

const origin='https://soldkicks.com',ref='aloahvgxogdhyflipppr';
const workerPath='/api/internal/auction-multi-seller-worker', webhookPath='/api/webhooks/stripe-auction-multi-seller';
const schedulerPath='/api/internal/auction-multi-seller-scheduler';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest();
const answer=(status,state)=>Response.json({state},{status,headers:{'Cache-Control':'private, no-store'}});
const leaderId=account=>typeof account==='string'&&/^acct_[A-Za-z0-9]{4,120}$/.test(account)&&account!==platform;
const workOps=new Set(['read_exact_room_round','acquire_mapped_round','reserve_provider_lane','bind_provider_intent']);

function scope(env,purpose){
  if(env?.VERCEL_ENV!=='production'||env.NEXT_PUBLIC_APP_URL!==origin||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://'+ref+'.supabase.co'||env.STRIPE_MODE!=='test'||
    (purpose==='webhook_proof'?env.SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT!=='verify':
      env.SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT!=='drain'))return null;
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
async function choices(request,fields='roomId,roundId'){
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return null;
  const reader=request.body?.getReader();if(!reader)return null;
  const decoder=new TextDecoder('utf-8',{fatal:true});let n=0,raw='';
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;
      n+=value.length;if(n>1024){await reader.cancel();return null;}raw+=decoder.decode(value,{stream:true});}
    const p=JSON.parse(raw+decoder.decode());
    return p&&Object.keys(p).sort().join(',')===fields&&[p.roomId,p.roundId].every(uuid)?p:null;
  }catch{return null;}finally{reader.releaseLock();}
}
export const liveMultiSellerRpcPrefix='soldkicks_auction_multi_live_';
const runtime=(rpc,op,args)=>rpc(liveMultiSellerRpcPrefix+op,args);
async function attest(rpc,purpose,deployedSha){
  const result=await runtime(rpc,'assert_scope',{p_platform:platform,p_purpose:purpose});
  return result?.state==='multi_seller_runtime_verified'&&result.databaseRef===ref&&result.purpose===purpose&&
    (purpose!=='worker'||(/^[a-f0-9]{40}$/.test(deployedSha??'')&&result.deploymentSha===deployedSha));
}
async function authoritativePlatform(stripe){
  if((await stripe.accounts.retrieve(null))?.id!==platform)throw Error('Stripe platform mismatch');
}
function compose(rpc,readStripe){
  const bridge=(name,args)=>name==='soldkicks_auction_read_multi_seller_claim'?runtime(rpc,'read_exact_claim',args):
    name==='soldkicks_auction_read_multi_seller_winner_auth_claim'?runtime(rpc,'read_winner_auth_claim',args):rpc(name,args);
  return buildMultiSellerAuctionPaymentRouting({rpc:bridge,readStripe,async readLiveAccount(account){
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
    if(!await attest(rpc,'worker',env.VERCEL_GIT_COMMIT_SHA))return answer(404,'unavailable');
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
      const c=await runtime(rpc,'read_exact_claim',{p_round:ids.roundId,p_claim:key});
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
        const {payment_method_types:methods,...dynamicParams}=params;
        if(!Array.isArray(methods)||methods.join(',')!=='card')throw Error('Auction winner card-only scope mismatch');
        return {stripeAccount:account,intent:await writeStripe.paymentIntents.create(
          {...dynamicParams,allowed_payment_method_types:['card']},{...opts,idempotencyKey:p.idempotencyKey})};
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

export async function multiSellerLiveWebhook(request,{env,rpc,makeStripe,reportVerificationFailure}){
  // Before activation the dedicated destination may prove a genuine live
  // Connect event without reading the order ledger or mutating payments.
  // Never acknowledge terminal events in this mode: Stripe must retry them.
  if(env?.SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT==='verify'){
    const proofCfg=scope(env,'webhook_proof');
    if(!proofCfg||!exactRequest(request,webhookPath))return answer(404,'unavailable');
    let verificationStage='stripe_client';
    try{
      const stripe=makeStripe(proofCfg.read);
      verificationStage='signed_event';
      const event=await readSignedAuctionStripeEvent(request,stripe,proofCfg.sign);
      if(event?.livemode!==true||!/^evt_[A-Za-z0-9]{4,120}$/.test(event.id??''))
        return answer(400,'unverified');
      if(event.type!=='account.updated')return answer(503,'retry');
      if(!leaderId(event.account)||event.data?.object?.object!=='account'||event.data.object.id!==event.account)
        return answer(400,'unverified');
      verificationStage='platform_read';
      await authoritativePlatform(stripe);
      verificationStage='seller_read';
      if((await stripe.accounts.retrieve(event.account))?.id!==event.account)return answer(400,'unverified');
      return answer(200,'signed_connect_delivery_verified');
    }catch(error){
      const status=error?.statusCode;
      try{reportVerificationFailure?.(verificationStage,[401,403,404,429,500,502,503,504].includes(status)?status:null);}
      catch{ /* Diagnostics must not alter delivery behavior. */ }
      return answer(503,'retry');
    }
  }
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
        readFrozenClaim:(round,claim)=>runtime(rpc,'read_exact_claim',{p_round:round,p_claim:claim}),
        async commitVerifiedTerminal({claim,eventId,intentId,action}){
          // Server-side terminal RPC must atomically fence the frozen mapping
          // again and dedupe the captured order or zero-capture result.
          const state=await runtime(rpc,'consume_verified_terminal',{p_round:claim.roundId,p_claim:claim.claimKey,
            p_event:eventId,p_intent:intentId,p_action:action});
          if(action==='paid_order'&&['applied','duplicate'].includes(state)){
            const retired=await runtime(rpc,'release_paid_room',{p_round:claim.roundId});
            if(!['applied','duplicate'].includes(retired))return 'review';
          }
          return state;
        },
      },
    });
    return ['applied','duplicate','quarantined'].includes(result.state)?answer(200,result.state):answer(503,'retry');
  }catch{return answer(503,'retry');}
}


const schedReply=(status,state)=>new Response(null,{status,headers:{
  'Cache-Control':'private, no-store','X-SoldKicks-Auction-State':state,
}});
const schedulerContext='soldkicks-auction-multi-seller-v1:HEAD:'+schedulerPath+':';
const schedulerProbeContext='soldkicks-auction-multi-seller-probe-v1:HEAD:'+schedulerPath+':';
const noBrowserHeaders=request=>!['origin','cookie','sec-fetch-site'].some(h=>request.headers.has(h));
export async function multiSellerLiveScheduler(request,ports){
  const {env,rpc,defer,reportReview,cleanupEntryHolds,cleanupConfigured,listUnpaidStockReleases,releaseUnpaidStock}=ports;
  const secret=env?.SOLDKICKS_MULTI_SELLER_AUCTION_SCHEDULER_SECRET;
  const url=new URL(request.url);
  const stamp=request.headers.get('x-soldkicks-auction-time')??'';
  const sig=request.headers.get('x-soldkicks-auction-signature')??'';
  const purpose=request.headers.get('x-soldkicks-auction-purpose');
  const probe=purpose==='probe';
  const verifyOnly=probe&&env?.SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT==='verify';
  const cfg=scope(env,verifyOnly?'webhook_proof':'worker');
  const now=Math.floor(Date.now()/1000);
  if(!cfg||request.method!=='HEAD'||url.origin!==origin||url.pathname!==schedulerPath||url.search||!noBrowserHeaders(request)||
    (purpose!==null&&!probe)||(!probe&&typeof defer!=='function')||!/^[A-Za-z0-9_-]{32,160}$/.test(secret??'')||
    [cfg.bearer,env.CRON_SECRET,env.CONNECT_PREVIEW_CRON_SECRET,env.STOREFRONT_DROPS_CRON_SECRET,
      env.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET,env.SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET].includes(secret)||
    !/^\d{10}$/.test(stamp)||!/^[a-f0-9]{64}$/.test(sig)||Math.abs(now-Number(stamp))>30||
    !timingSafeEqual(Buffer.from(sig,'hex'),createHmac('sha256',secret).update((probe?schedulerProbeContext:schedulerContext)+stamp).digest()))
    return schedReply(404,'unavailable');
  try{
    if(!await attest(rpc,'scheduler'))return schedReply(404,'unavailable');
    if(probe)return verifyOnly||cleanupConfigured?.()===true
      ?schedReply(200,'verified_read_only'):schedReply(404,'unavailable');
    defer(async()=>{
      // Recovery does not depend on round discovery or intake being open;
      // isolate failures so a bad auction cannot leave unrelated holds pending.
      const processDueRounds=async()=>{
        const due=await runtime(rpc,'list_due_rounds',{p_limit:3});
        if(!Array.isArray(due)||due.length>3||due.some(r=>!uuid(r?.roomId)||!uuid(r?.roundId))||
          new Set(due.map(r=>r.roundId)).size!==due.length)return false;
        const done=await Promise.allSettled(due.map(({roomId,roundId})=>multiSellerLiveWorker(
          new Request(origin+workerPath,{method:'POST',body:JSON.stringify({roomId,roundId}),
            headers:{Authorization:'Bearer '+cfg.bearer,'Content-Type':'application/json'}}),ports)));
        return done.every(r=>r.status==='fulfilled'&&r.value.status===200);
      };
      const recoverHolds=async()=>typeof cleanupEntryHolds==='function'&&(await cleanupEntryHolds())?.state==='complete';
      const releaseProvenUnpaid=async()=>{
        if(typeof listUnpaidStockReleases!=='function'||typeof releaseUnpaidStock!=='function')return false;
        const rows=await listUnpaidStockReleases(3);
        if(!Array.isArray(rows)||rows.length>3||rows.some(r=>!uuid(r?.roomId)||!uuid(r?.roundId)||
          Object.keys(r).sort().join(',')!=='roomId,roundId')||new Set(rows.map(r=>r.roundId)).size!==rows.length)
          return false;
        const done=await Promise.allSettled(rows.map(row=>releaseUnpaidStock(row)));
        return done.every(r=>r.status==='fulfilled'&&['released','duplicate'].includes(r.value));
      };
      const result=await Promise.allSettled([recoverHolds(),processDueRounds(),releaseProvenUnpaid()]);
      if(result.some(x=>x.status!=='fulfilled'||x.value!==true))reportReview?.();
    });
    return schedReply(202,'accepted');
  }catch{return schedReply(503,'review');}
}


const authPath='/api/live/direct-auction-multi-seller/winner-auth';
const authReply=(status,state,details={})=>Response.json({state,...details},{status,
  headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
export async function multiSellerLiveWinnerAuth(request,{env,rpc,makeStripe,viewer}){
  const cfg=scope(env,'worker'),url=new URL(request.url);
  // Both live auction lanes run on the same SoldKicks Stripe platform.
  // Only the client-side publishable identifier is shareable; server credentials stay separate.
  const pk=env?.SOLDKICKS_MULTI_SELLER_AUCTION_PUBLISHABLE_KEY??env?.SOLDKICKS_DIRECT_AUCTION_LIVE_PUBLISHABLE_KEY;
  if(!cfg||env.SOLDKICKS_MULTI_SELLER_AUCTION_WINNER_AUTH!=='enabled'||!/^pk_live_[A-Za-z0-9]{16,}$/.test(pk??'')||
    request.method!=='POST'||url.origin!==origin||url.pathname!==authPath||url.search||
    request.headers.get('origin')!==origin||![null,'same-origin'].includes(request.headers.get('sec-fetch-site')))
    return authReply(404,'unavailable');
  try{
    const input=await choices(request,'action,roomId,roundId');
    if(!input||!['status','start'].includes(input.action))return authReply(400,'invalid_request');
    const user=await viewer();
    if(!uuid(user?.id)||user.is_anonymous||!user.email_confirmed_at||!await attest(rpc,'winner_auth'))
      return authReply(404,'unavailable');
    const read=makeStripe(cfg.read),routing=compose(rpc,read);
    const loc={roomId:input.roomId,roundId:input.roundId,
      viewer:{id:user.id,isAnonymous:false,emailVerified:true}};
    const before=await routing.routeWinnerAuthentication(loc);
    if(before.state!=='authentication_required')return authReply(409,'payment_review');
    if(input.action==='status')return authReply(200,'authentication_required');
    const c=before.claim,opts={stripeAccount:c.sellerAccount};
    if(before.requiresSameCardConfirmation){
      const write=makeStripe(cfg.write);
      await authoritativePlatform(write);
      const idem='soldkicks-win-auth-v1-'+hash(
        [c.roundId,c.claimKey,c.intentId,c.sellerAccount,c.paymentMethodId].join(':')).toString('hex');
      const ok=await runtime(rpc,'reserve_winner_auth',{
        p_room:c.roomId,p_round:c.roundId,p_buyer:c.buyerId,p_claim:c.claimKey,p_intent:c.intentId,p_key:idem,
      });
      if(ok!==true)return authReply(409,'payment_review');
      const routed=await routing.routeWinnerAuthentication(loc);
      if(routed.state!=='authentication_required'||routed.intentId!==c.intentId||
        routed.claim.paymentMethodId!==c.paymentMethodId||routed.accountOptions.stripeAccount!==c.sellerAccount)
        return authReply(409,'payment_review');
      if(routed.requiresSameCardConfirmation){
        try{await write.paymentIntents.confirm(c.intentId,{payment_method:c.paymentMethodId,off_session:false,use_stripe_sdk:true},
          {...opts,idempotencyKey:idem});}catch{ /* Refresh only the durable same-account observation. */ }
      }
    }
    const i=await read.paymentIntents.retrieve(c.intentId,{},opts);
    if(!currentIntent(i,c,c.intentId))return authReply(409,'payment_review');
    if(i.payment_method===c.paymentMethodId&&(i.status==='processing'||(i.status==='succeeded'&&
      i.amount_received===c.amountCents&&i.amount_capturable===0)))return authReply(200,'awaiting_confirmation');
    const check=await routing.routeWinnerAuthentication(loc);
    if(check.state!=='authentication_required'||check.requiresSameCardConfirmation||check.intentId!==c.intentId||
      check.accountOptions.stripeAccount!==c.sellerAccount||i.status!=='requires_action'||
      i.next_action?.type!=='use_stripe_sdk'||i.payment_method!==c.paymentMethodId||
      i.amount_received!==0||i.amount_capturable!==0)return authReply(409,'payment_review');
    const prefix=c.intentId+'_secret_',clientSecret=i.client_secret;
    if(typeof clientSecret!=='string'||!clientSecret.startsWith(prefix)||!/^[A-Za-z0-9]{8,160}$/.test(clientSecret.slice(prefix.length)))
      return authReply(409,'payment_review');
    return authReply(200,'authentication_required',{clientSecret,publishableKey:pk,stripeAccount:c.sellerAccount});
  }catch{return authReply(503,'unavailable');}
}
