import {dedicatedSellerFixture,dedicatedSellerFixtures,conflictsWithDedicatedSeller} from './soldkicks-sandbox-dedicated-sellers.mjs';
// Isolated hosted Sandbox composition. Never shares an RPC, key or route with
// production or the original one-seller rehearsal.
import {createHash,timingSafeEqual} from 'node:crypto';
import {processMappedAuctionTick} from './soldkicks-live-direct-auction-pipeline.mjs';
import {buildAuctionSettlementStore} from './soldkicks-live-direct-auction-settlement-store.mjs';
import {buildAuctionStripeEventVerifier} from './soldkicks-live-direct-auction-stripe-event.mjs';
import {isDefinitiveAuctionDecline,reconcileAuctionTerminal} from './soldkicks-live-direct-auction-timer-worker.mjs';

import {multiSellerSandboxDatabaseRef as sandboxRef,
  multiSellerSandboxStripePlatform as historicalPlatform,
  readMultiSellerSandboxGeneratedOrigin} from './soldkicks-multi-seller-auction-sandbox-origin.mjs';
const livePlatform='acct_1UhWcfL3kS8Xmdg8';
const excludedSeller='acct_1UhZiHLXC9a8QD9m';
const excludedProfiles=['f15640dd-29a2-41d7-b095-53af68694072','9ed2292f-23c8-45e7-befd-1af15b9d43f6'];
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const stripeId=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'_[A-Za-z0-9]{4,120}$').test(x);
const hash=x=>createHash('sha256').update(x).digest();
const ref=x=>typeof x==='string'?x:x?.id??null;
const ops=new Set(['read_exact_room_round','acquire_mapped_round','read_exact_claim','reserve_provider_lane',
  'bind_provider_intent','consume_verified_terminal','release_paid_room','read_winner_auth_claim','reserve_winner_auth']);
const paths={worker:'/api/internal/auction-multi-seller-sandbox-worker',webhook:'/api/webhooks/stripe-auction-multi-seller-sandbox',
  winner:'/api/live/direct-auction-sandbox/winner-auth'};
const answer=(status,state,extra={})=>Response.json({state,...extra},{status,headers:{
  'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
}});

export function readMultiSellerAuctionSandboxScope(env){
  const key=env?.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY;
  const platform=env?.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM;
  const origin=readMultiSellerSandboxGeneratedOrigin(env);
  if(!origin||!/^(sk|rk)_test_[A-Za-z0-9]{16,}$/.test(key??'')||
    [env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY].includes(key))
    return null;
  return {origin,key,platform};
}
function inLane(request,scope,path,webhook=false){
  if(!scope||request.method!=='POST')return false;
  const url=new URL(request.url);
  if(url.origin!==scope.origin||url.pathname!==path)return false;
  if(!url.search)return true;
  const q=[...url.searchParams];
  return webhook&&q.length===1&&q[0][0]==='x-vercel-protection-bypass'&&/^[A-Za-z0-9_-]{12,180}$/.test(q[0][1]);
}
async function payload(request,fields){
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return null;
  const reader=request.body?.getReader();
  if(!reader)return null;
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let n=0,raw='';
  try {
    for(;;){const {done,value}=await reader.read();if(done)break;
      n+=value.length;if(n>1024){await reader.cancel();return null;}raw+=decoder.decode(value,{stream:true});}
    const p=JSON.parse(raw+decoder.decode());
    if(fields==='roomId,roundId'&&p&&Object.keys(p).join(',')==='action'&&p.action==='verify_dedicated_sellers')return p;
    return p&&Object.keys(p).sort().join(',')===fields&&[p.roomId,p.roundId].every(uuid)?p:null;
  }catch{return null;}finally{reader.releaseLock();}
}
function dbPort(rpc){
  return (name,args)=>{
    const prefix='soldkicks_auction_';
    if(!name.startsWith(prefix)||!ops.has(name.slice(prefix.length)))throw Error('Unknown test-only auction operation');
    return rpc('soldkicks_auction_multi_test_'+name.slice(prefix.length),args);
  };
}
async function prove(rpc,scope){
  const a=await rpc('soldkicks_auction_multi_test_assert_scope',{p_platform:scope.platform,p_origin:scope.origin});
  return a?.state==='sandbox_verified'&&a.databaseRef===sandboxRef;
}
async function platformOK(stripe,scope){
  const platform=await stripe.accounts.retrieve(null);
  if(platform?.id!==scope.platform||(platform.livemode!==undefined&&platform.livemode!==false))throw Error('Sandbox platform mismatch');
}
export async function assertMultiSellerSandboxSeller(stripe,scope,seller,profile){
  if(!stripeId(seller,'acct')||!uuid(profile)||excludedProfiles.includes(profile)||
    [scope.platform,livePlatform,excludedSeller].includes(seller)||
    conflictsWithDedicatedSeller(profile,seller))throw Error('Sandbox seller mismatch');
  const historical=dedicatedSellerFixture(profile,seller);
  if(historical&&scope.platform!==historicalPlatform)throw Error('Sandbox seller mismatch');
  await platformOK(stripe,scope);
  const a=await stripe.accounts.retrieve(seller);
  if(a?.id!==seller||(a.livemode!==undefined&&a.livemode!==false)||a.country!=='US'||
    a.metadata?.profile_id!==profile||
    (historical?(a.metadata.soldkicks_onboarding_scope!==historical.marker||
      a.metadata.soldkicks_direct_scope!==undefined):a.metadata.soldkicks_direct_scope!=='soldkicks_live_direct_marketplace_v1')||
    !(a.type==='standard'||historical&&a.type==='none')||a.controller?.fees?.payer!=='account'||
    a.controller?.losses?.payments!=='stripe'||a.controller?.requirement_collection!=='stripe'||a.controller?.stripe_dashboard?.type!=='full'||
    a.charges_enabled!==true||a.payouts_enabled!==true||a.details_submitted!==true||
    a.capabilities?.card_payments!=='active'||a.capabilities?.transfers!=='active'||
    a.requirements?.disabled_reason!==null||
    !['currently_due','past_due','pending_verification'].every(key=>Array.isArray(a.requirements[key])&&!a.requirements[key].length))
    throw Error('Sandbox seller unavailable');
}
function checkedIntent(i,account){
  if(i?.livemode!==false||i.object!=='payment_intent')throw Error('Only Sandbox PaymentIntents allowed');
  return {intent:i,stripeAccount:account};
}
function isClaim(c,scope){
  return uuid(c?.sellerId)&&uuid(c.buyerId)&&c.sellerId!==c.buyerId&&
    stripeId(c.sellerAccount,'acct')&&![scope.platform,livePlatform].includes(c.sellerAccount);
}
export async function multiSellerSandboxWorker(request,{env,makeStripe,rpc}){
  const scope=readMultiSellerAuctionSandboxScope(env),token=env?.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_WORKER_SECRET;
  if(!inLane(request,scope,paths.worker)||typeof token!=='string'||token.length<32||
    [env.CRON_SECRET,env.SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET,env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_WORKER_SECRET].includes(token)||
    !timingSafeEqual(hash(request.headers.get('authorization')??''),hash('Bearer '+token)))
    return answer(404,'unavailable');
  try{
    const ids=await payload(request,'roomId,roundId');
    if(!ids)return answer(400,'invalid_request');
    if(ids.action==='verify_dedicated_sellers'){
      const stripe=makeStripe(scope.key);
      // Check the exact two providers before writing either attestation. The RPC
      // independently re-reads each profile's roster and exact Sandbox origin.
      for(const fixture of dedicatedSellerFixtures)
        await assertMultiSellerSandboxSeller(stripe,scope,fixture.accountId,fixture.sellerId);
      for(const fixture of dedicatedSellerFixtures){
        const saved=await rpc('soldkicks_auction_multi_test_attest_historical_seller',{
          p_actor:fixture.sellerId,p_account:fixture.accountId,p_platform:scope.platform,p_origin:scope.origin,
          p_provider_profile:fixture.sellerId,p_provider_mode:'test',
        });
        if(saved!==true)return answer(409,'sandbox_verification_not_recorded');
      }
      return await prove(rpc,scope)?answer(200,'sandbox_sellers_verified'):answer(409,'sandbox_scope_not_ready');
    }
    if(!await prove(rpc,scope))return answer(404,'unavailable');
    const db=dbPort(rpc);
    const base=buildAuctionSettlementStore(db);
    const pair={p_room:ids.roomId,p_round:ids.roundId};
    const frozen=()=>db('soldkicks_auction_read_exact_room_round',pair);
    const round=await frozen();
    const exact=r=>r?.roomId===ids.roomId&&r.roundId===ids.roundId&&uuid(r.sellerId)&&
      stripeId(r.sellerAccount,'acct')&&![scope.platform,livePlatform].includes(r.sellerAccount)&&
      r.sellerId===round?.sellerId&&r.sellerAccount===round?.sellerAccount;
    if(!exact(round))return answer(404,'unavailable');
    // An expired round without an accepted bid can close without calling Stripe.
    const closed=await rpc('soldkicks_auction_multi_test_close_empty_round',{
      p_platform:scope.platform,p_origin:scope.origin,p_room:ids.roomId,p_actor:round.sellerId,p_round:ids.roundId,
    });
    if(['closed','closed_entry_review'].includes(closed))return answer(200,closed);
    const stripe=makeStripe(scope.key),account=round.sellerAccount;
    await platformOK(stripe,scope);
    const dbFence=async (name,args)=>{
      const p=await db(name,args);
      if(name==='soldkicks_auction_read_exact_room_round')return exact(p)?p:null;
      if(name==='soldkicks_auction_read_exact_claim')return isClaim(p,scope)&&p.sellerId===round.sellerId&&p.sellerAccount===account?p:null;
      return p;
    };
    const bound=async (meta,pi,opts,forWrite)=>{
      if(opts?.stripeAccount!==account||meta?.soldkicks_auction_round!==ids.roundId||!uuid(meta.soldkicks_auction_claim)||
        !exact(await frozen()))throw Error('Sandbox round binding mismatch');
      const c=await dbFence('soldkicks_auction_read_exact_claim',{p_round:ids.roundId,p_claim:meta.soldkicks_auction_claim});
      if(!c||c.intentId!==pi)throw Error('Sandbox claim changed');
      if(forWrite)await assertMultiSellerSandboxSeller(stripe,scope,account,c.sellerId);
      return c;
    };
    const retrieve=async (pi,opts)=>{
      if(opts?.stripeAccount!==account)throw Error('Sandbox Stripe account mismatch');
      const value=await stripe.paymentIntents.retrieve(pi,{}, {stripeAccount:account});
      await bound(value?.metadata,pi,opts,false);
      return checkedIntent(value,account);
    };
    const provider={
      async createIntent(params,opts){
        const c=await bound(params.metadata,null,opts,true);
        if(params.confirm!==false||params.amount!==c.amountCents||params.application_fee_amount!==c.feeCents||
          params.customer!==c.customerId||params.payment_method!==c.paymentMethodId)throw Error('Sandbox winner scope mismatch');
        const {payment_method_types:methods,...dynamicParams}=params;
        if(!Array.isArray(methods)||methods.join(',')!=='card')throw Error('Sandbox winner card-only scope mismatch');
        return checkedIntent(await stripe.paymentIntents.create({...dynamicParams,allowed_payment_method_types:['card']},
          {stripeAccount:account,idempotencyKey:opts.idempotencyKey}),account);
      },
      retrieveIntent:retrieve,
      async confirmIntent(pi,params,opts){
        const known=await retrieve(pi,opts);
        if(known.intent.status!=='requires_confirmation')return known;
        await bound(known.intent.metadata,pi,opts,true);
        return checkedIntent(await stripe.paymentIntents.confirm(pi,params,{stripeAccount:account,idempotencyKey:opts.idempotencyKey}),account);
      },
      async cancelDefinitiveDecline(pi,claim,opts){
        const known=await retrieve(pi,opts);
        if(!isDefinitiveAuctionDecline(known.intent,claim))return known;
        return checkedIntent(await stripe.paymentIntents.cancel(pi,{}, {stripeAccount:account,idempotencyKey:opts.idempotencyKey}),account);
      },
    };
    const result=await processMappedAuctionTick(ids,{provider,serviceRpc:dbFence,settlementStore:base,expectedLivemode:false});
    return answer(['provider_or_store_pending','review'].includes(result.state)?503:200,result.state);
  }catch{return answer(503,'review');}
}

export async function multiSellerSandboxWebhook(request,{env,makeStripe,rpc}){
  const scope=readMultiSellerAuctionSandboxScope(env),sign=env?.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_WEBHOOK_SECRET;
  if(!inLane(request,scope,paths.webhook,true)||!/^whsec_[A-Za-z0-9]{16,}$/.test(sign??'')||
    [env.STRIPE_WEBHOOK_SECRET,env.STRIPE_LIVE_WEBHOOK_SECRET,env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_SECRET,
      env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_WEBHOOK_SECRET].includes(sign))return answer(404,'unavailable');
  try{
    if(!await prove(rpc,scope))return answer(404,'unavailable');
    const db=dbPort(rpc),stripe=makeStripe(scope.key),base=buildAuctionSettlementStore(db);
    const readFrozenClaim=async (...a)=>{
      const c=await base.readFrozenClaim(...a);
      return isClaim(c,scope)?c:null;
    };
    const verify=buildAuctionStripeEventVerifier({
      stripe:{webhooks:stripe.webhooks,paymentIntents:{async retrieve(...a){
        await platformOK(stripe,scope);return stripe.paymentIntents.retrieve(...a);
      }}},signingSecret:sign,platformAccountId:scope.platform,expectedLivemode:false,allowSignedIgnore:true,readFrozenClaim,
    });
    const proof=await verify(request);
    if(proof?.ignored)return answer(200,'received');
    if(proof?.unverified)return answer(503,'retry');
    if(!proof)return answer(400,'unverified');
    const c=proof.charge;
    if(c&&(c.refunded!==false||c.disputed!==false||c.amount_refunded!==0||c.transfer!=null||c.transfer_data!=null||
      c.transfer_group!=null||c.on_behalf_of!=null||c.payment_method_details?.type!=='card'||
      (proof.type==='payment_intent.canceled'&&(c.paid!==false||c.status!=='failed'))))return answer(503,'retry');
    const result=await reconcileAuctionTerminal(request,{
      expectedLivemode:false,verifySignedEvent:async()=>proof,
      store:{...base,readFrozenClaim,async commitVerifiedTerminal({claim,eventId,intentId,action}){
        const r=await db('soldkicks_auction_consume_verified_terminal',{p_round:claim.roundId,p_claim:claim.claimKey,
          p_event:eventId,p_intent:intentId,p_action:action});
        if(action==='paid_order'&&['applied','duplicate'].includes(r)){
          const release=await db('soldkicks_auction_release_paid_room',{p_round:claim.roundId});
          if(!['applied','duplicate'].includes(release))return 'review';
        }
        return r;
      }},
    });
    return ['applied','duplicate','quarantined'].includes(result.state)?answer(200,result.state):answer(503,'retry');
  }catch{return answer(503,'retry');}
}

export async function multiSellerSandboxWinnerAuth(request,{env,makeStripe,rpc,viewer}){
  const scope=readMultiSellerAuctionSandboxScope(env),publicKey=env?.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PUBLISHABLE_KEY;
  if(!inLane(request,scope,paths.winner)||request.headers.get('origin')!==scope.origin||
    ![null,'same-origin'].includes(request.headers.get('sec-fetch-site'))||!/^pk_test_[A-Za-z0-9]{16,}$/.test(publicKey??''))
    return answer(404,'unavailable');
  try{
    const buyer=await viewer(),ids=await payload(request,'action,roomId,roundId');
    if(!uuid(buyer?.id)||buyer.is_anonymous||!buyer.email_confirmed_at)return answer(404,'unavailable');
    if(!ids||!['status','start'].includes(ids.action))return answer(400,'invalid_request');
    if(!await prove(rpc,scope))return answer(404,'unavailable');
    const services=dbPort(rpc);
    const args={p_room:ids.roomId,p_round:ids.roundId,p_buyer:buyer.id};
    const read=()=>services('soldkicks_auction_read_winner_auth_claim',args);
    const initial=await read();
    if(!isClaim(initial,scope)||initial.state!=='charging'||initial.roomId!==ids.roomId||initial.roundId!==ids.roundId||
      initial.buyerId!==buyer.id||!uuid(initial.claimKey)||!stripeId(initial.intentId,'pi')||
      !stripeId(initial.customerId,'cus')||!stripeId(initial.paymentMethodId,'pm')||
      !Number.isSafeInteger(initial.amountCents)||initial.amountCents<50||
      initial.feeCents!==Math.floor((7*initial.amountCents+50)/100))return answer(404,'unavailable');
    const same=other=>['roomId','roundId','claimKey','sellerId','sellerAccount','buyerId','intentId',
      'customerId','paymentMethodId','amountCents','feeCents','state'].every(k=>initial[k]===other?.[k]);
    const frozen=async()=>{
      const r=await services('soldkicks_auction_read_exact_room_round',{p_room:ids.roomId,p_round:ids.roundId});
      return r?.roomId===ids.roomId&&r.roundId===ids.roundId&&r.sellerId===initial.sellerId&&r.sellerAccount===initial.sellerAccount;
    };
    if(!await frozen())return answer(404,'unavailable');
    const stripe=makeStripe(scope.key),opts={stripeAccount:initial.sellerAccount};
    await platformOK(stripe,scope);
    async function observe(){
      const p=checkedIntent(await stripe.paymentIntents.retrieve(initial.intentId,{},opts),initial.sellerAccount).intent;
      if(p.id!==initial.intentId||p.amount!==initial.amountCents||p.currency!=='usd'||
        p.application_fee_amount!==initial.feeCents||p.capture_method!=='automatic'||p.confirmation_method!=='automatic'||
        p.transfer_data!=null||p.on_behalf_of!=null||p.transfer_group!=null||ref(p.customer)!==initial.customerId||
        p.metadata?.soldkicks_auction_round!==initial.roundId||p.metadata?.soldkicks_auction_claim!==initial.claimKey||
        !Array.isArray(p.payment_method_types)||p.payment_method_types.join(',')!=='card')throw Error('Sandbox winner intent mismatch');
      return p;
    }
    function needsSameCard(p){
      const error=p.last_payment_error,method=ref(p.payment_method),offered=ref(error?.payment_method);
      return p.status==='requires_payment_method'&&p.amount_received===0&&p.amount_capturable===0&&!p.next_action&&
        (error?.code==='authentication_required'||error?.decline_code==='authentication_required')&&
        (method===initial.paymentMethodId||(!method&&offered===initial.paymentMethodId))&&(!offered||offered===initial.paymentMethodId);
    }
    let pi=await observe();
    if(needsSameCard(pi)){
      if(ids.action==='status')return answer(200,'authentication_required');
      await assertMultiSellerSandboxSeller(stripe,scope,initial.sellerAccount,initial.sellerId);
      if(!await frozen()||!same(await read()))return answer(404,'unavailable');
      const key='soldkicks-win-auth-v1-'+hash(
        [initial.roundId,initial.claimKey,initial.intentId,initial.sellerAccount,initial.paymentMethodId].join(':')).toString('hex');
      const ok=await services('soldkicks_auction_reserve_winner_auth',{...args,
        p_claim:initial.claimKey,p_intent:initial.intentId,p_key:key});
      if(ok!==true)return answer(409,'payment_review');
      pi=await observe();
      if(needsSameCard(pi)){
        try{await stripe.paymentIntents.confirm(initial.intentId,
          {payment_method:initial.paymentMethodId,off_session:false,use_stripe_sdk:true},{...opts,idempotencyKey:key});}
        catch{ /* Don't trust a thrown Stripe payload. Re-read only the bound Intent. */ }
        pi=await observe();
      }
    }
    if(!same(await read()))return answer(404,'unavailable');
    const exactMethod=ref(pi.payment_method)===initial.paymentMethodId;
    if(exactMethod&&(pi.status==='processing'||(pi.status==='succeeded'&&
      pi.amount_received===initial.amountCents&&pi.amount_capturable===0)))return answer(200,'awaiting_confirmation');
    if(!exactMethod||pi.status!=='requires_action'||pi.next_action?.type!=='use_stripe_sdk'||
      pi.amount_received!==0||pi.amount_capturable!==0)return answer(409,'payment_review');
    if(ids.action==='status')return answer(200,'authentication_required');
    const prefix=pi.id+'_secret_',clientSecret=pi.client_secret;
    if(typeof clientSecret!=='string'||!clientSecret.startsWith(prefix)||!/^[A-Za-z0-9]{8,160}$/.test(clientSecret.slice(prefix.length)))
      return answer(409,'payment_review');
    return answer(200,'authentication_required',{clientSecret,publishableKey:publicKey,stripeAccount:initial.sellerAccount});
  }catch{return answer(503,'unavailable');}
}
