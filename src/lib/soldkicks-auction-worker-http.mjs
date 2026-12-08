import {timingSafeEqual,createHash,createHmac} from 'node:crypto';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash=x=>createHash('sha256').update(x).digest();
const reply=(state,status=200)=>Response.json({state},{status,headers:{'Cache-Control':'no-store'}});
export const productionConnectPlatform='acct_1UhWcfL3kS8Xmdg8';
export const pilotSellerAccount='acct_1Uk6uMQ6vSdwFPCm';
export const pilotSellerProfile='9ed2292f-23c8-45e7-befd-1af15b9d43f6';
const origin='https://soldkicks.com';
const restrictedKey=/^rk_live_[A-Za-z0-9]{16,}$/;
const endpointSecret=/^whsec_[A-Za-z0-9]{16,}$/;
function schedulerSecret(env){
  const secret=env.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET;
  return /^[A-Za-z0-9_-]{32,160}$/.test(secret??'')&&
    ![env.CRON_SECRET,env.SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET,
      env.STOREFRONT_DROPS_CRON_SECRET,env.CONNECT_PREVIEW_CRON_SECRET].includes(secret)?secret:null;
}
export function hasDedicatedDirectAuctionPilotCredentials(env){
  const writer=env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY;
  const reader=env.SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY;
  const hook=env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_SECRET;
  const bearer=env.SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET;
  return restrictedKey.test(writer??'')&&restrictedKey.test(reader??'')&&writer!==reader&&
    ![env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY,
      env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_KEY,env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_READ_KEY]
      .some(key=>key===writer||key===reader)&&
    endpointSecret.test(hook??'')&&![env.STRIPE_WEBHOOK_SECRET,env.STRIPE_LIVE_WEBHOOK_SECRET,env.STRIPE_WEBHOOK_SECRET_LIVE,
      env.STRIPE_WEBHOOK_SIGNING_SECRET,env.STRIPE_LIVE_PAYOUT_WEBHOOK_SECRET,env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_WEBHOOK_SECRET,
      env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_WEBHOOK_SECRET,env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_WEBHOOK_SECRET].includes(hook)&&
    typeof bearer==='string'&&bearer.length>=32&&schedulerSecret(env)!==null&&bearer!==env.CRON_SECRET;
}
const workerPath='/api/internal/auction-worker';
function exactWorkerUrl(request){
  const url=new URL(request.url);
  return url.origin===origin&&url.pathname===workerPath&&!url.search;
}
export function hasExactDirectAuctionPilotScope(env){
  return env.VERCEL_ENV==='production'&&env.NEXT_PUBLIC_SUPABASE_URL==='https://aloahvgxogdhyflipppr.supabase.co'&&
    env.NEXT_PUBLIC_APP_URL===origin&&env.STRIPE_MODE==='test'&&
    env.SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE===pilotSellerProfile&&
    env.SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT===pilotSellerAccount&&
    env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='live'&&env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE==='drain'&&
    env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY==='approved';
}
export function approvedWorkerSeller(env){
  const profileId=env.SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE;
  const accountId=env.SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT;
  return uuid.test(profileId??'')&&/^acct_[A-Za-z0-9]{4,120}$/.test(accountId??'')&&accountId!==productionConnectPlatform
    ?{profileId,accountId}:null;
}
export function workerMode(env){
  if(env.VERCEL_ENV!=='production'||env.NEXT_PUBLIC_SUPABASE_URL!=='https://aloahvgxogdhyflipppr.supabase.co')return 'off';
  if(env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='verify')return 'verify';
  return hasExactDirectAuctionPilotScope(env)&&hasDedicatedDirectAuctionPilotCredentials(env)?'live':'off';
}
export async function handleAuctionWorker(request,{env,readExactRound,runExactRound}){
  const mode=workerMode(env), secret=env.SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET;
  if(mode==='off'||!exactWorkerUrl(request)||typeof secret!=='string'||secret.length<32)return reply('unavailable',404);
  const bearer=request.headers.get('authorization')??'';
  if(!timingSafeEqual(hash(bearer),hash('Bearer '+secret)))return reply('unavailable',404);
  if(request.method!=='POST'||!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??'')||
    ['origin','cookie','sec-fetch-site'].some(header=>request.headers.has(header)))
    return reply('invalid_request',400);
  try {
    const reader=request.body?.getReader();if(!reader)return reply('invalid_request',400);
    let size=0,payload='';const decoder=new TextDecoder('utf-8',{fatal:true});
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;
      if(size>1024){await reader.cancel();return reply('invalid_request',400);}
      payload+=decoder.decode(value,{stream:true});}
    const body=JSON.parse(payload+decoder.decode());
    if(!body||Object.keys(body).sort().join(',')!=='roomId,roundId'||
      typeof body.roomId!=='string'||typeof body.roundId!=='string'||
      !uuid.test(body.roomId)||!uuid.test(body.roundId))return reply('invalid_request',400);
    const ids={roomId:body.roomId,roundId:body.roundId};
    if(mode==='verify'){
      const row=await readExactRound(ids);
      return row?.roomId===ids.roomId&&row?.roundId===ids.roundId?reply('verified_read_only'):reply('unavailable',404);
    }
    const result=await runExactRound(ids);
    return reply(result.state,
      ['provider_or_store_pending','review'].includes(result.state)?503:200);
  }catch{return reply('review',503);}
}

const schedulerResponse=(state,status)=>new Response(null,{status,headers:{
  'Cache-Control':'private, no-store','X-SoldKicks-Auction-State':state,
}});
const signatureContext='soldkicks-auction-dispatch-v2:HEAD:/api/internal/auction-worker:';

async function executeDispatch({discoverDue,runExactRound,cleanupEntryHolds},mode){
  // Independent bounded lanes: a winner lookup failure cannot prevent release
  // of verification-only holds. Verify mode never touches the Stripe ports.
  const cleanup=mode==='live'&&typeof cleanupEntryHolds==='function'
    ?Promise.resolve().then(()=>cleanupEntryHolds()).then(x=>x?.state==='complete',()=>false)
    :Promise.resolve(true);
  const run=async()=>{
    const rows=await discoverDue(3);
    if(!Array.isArray(rows)||rows.length>3)return false;
    const ids=new Set();
    for(const x of rows){
      if(typeof x?.roomId!=='string'||typeof x?.roundId!=='string'||
        !uuid.test(x.roomId)||!uuid.test(x.roundId)||ids.has(x.roundId))return false;
      ids.add(x.roundId);
    }
    if(mode==='verify')return true;
    const results=await Promise.allSettled(rows.map(async({roomId,roundId})=>runExactRound({roomId,roundId})));
    return !results.some(r=>r.status==='rejected'||['provider_or_store_pending','review'].includes(r.value?.state));
  };
  const [held,winners]=await Promise.all([cleanup,run().catch(()=>false)]);
  return held&&winners;
}

/**
 * @param {Request} request
 * @param {{env:Record<string,string|undefined>,discoverDue:(limit:number)=>Promise<unknown>,
 * runExactRound:(ids:{roomId:string,roundId:string})=>Promise<{state:string}>,
 * cleanupEntryHolds?:()=>Promise<{state:string}>,
 * defer?:(work:()=>Promise<void>)=>void,reportReview?:()=>void}} ports
 */
export async function handleAuctionDispatch(request,ports){
  const {env,defer,reportReview}=ports;
  const mode=workerMode(env), secret=schedulerSecret(env);
  const timestamp=request.headers.get('x-soldkicks-auction-time')??'';
  const signature=request.headers.get('x-soldkicks-auction-signature')??'';
  if(mode==='off'||!exactWorkerUrl(request)||!secret||request.method!=='HEAD'||
    ['origin','cookie','sec-fetch-site'].some(header=>request.headers.has(header))||
    !/^\d{10}$/.test(timestamp)||!/^[a-f0-9]{64}$/.test(signature)||
    Math.abs(Math.floor(Date.now()/1000)-Number(timestamp))>30)return schedulerResponse('unavailable',404);
  const expected=createHmac('sha256',secret).update(signatureContext+timestamp).digest();
  if(!timingSafeEqual(Buffer.from(signature,'hex'),expected))return schedulerResponse('unavailable',404);
  if(mode==='verify'){
    const verified=await executeDispatch(ports,mode);
    return verified?schedulerResponse('verified_read_only',200):schedulerResponse('review',503);
  }
  if(typeof defer!=='function')return schedulerResponse('review',503);
  try{
    // Durable rows and idempotency remain the recovery source if Next stops
    // the callback. HEAD acceptance is not evidence of payment or completion.
    defer(async()=>{
      if(!await executeDispatch(ports,mode))reportReview?.();
    });
    return schedulerResponse('accepted',202);
  }catch{return schedulerResponse('review',503);}
}
