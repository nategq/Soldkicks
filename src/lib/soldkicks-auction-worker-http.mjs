import {timingSafeEqual,createHash} from 'node:crypto';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash=x=>createHash('sha256').update(x).digest();
const reply=(state,status=200)=>Response.json({state},{status,headers:{'Cache-Control':'no-store'}});
export const productionConnectPlatform='acct_1UhWcfL3kS8Xmdg8';
const acct=/^acct_[A-Za-z0-9]{4,120}$/;
export function approvedWorkerSeller(env){
  const profileId=env.SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE;
  const accountId=env.SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT;
  return uuid.test(profileId??'')&&acct.test(accountId??'')&&accountId!==productionConnectPlatform
    ?{profileId,accountId}:null;
}
export function workerMode(env){
  if(env.VERCEL_ENV!=='production'||env.NEXT_PUBLIC_SUPABASE_URL!=='https://aloahvgxogdhyflipppr.supabase.co')return 'off';
  if(env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='verify')return 'verify';
  return env.STRIPE_MODE==='test'&&approvedWorkerSeller(env)&&
    env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='live'&&env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY==='approved'
    ?'live':'off';
}
export async function handleAuctionWorker(request,{env,readExactRound,runExactRound}){
  const mode=workerMode(env), secret=env.SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET;
  if(mode==='off'||typeof secret!=='string'||secret.length<32)return reply('unavailable',404);
  const bearer=request.headers.get('authorization')??'';
  if(!timingSafeEqual(hash(bearer),hash('Bearer '+secret)))return reply('unavailable',404);
  if(request.method!=='POST'||!request.headers.get('content-type')?.startsWith('application/json'))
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

// No route is scheduled by this module. Verification is a read-only readiness
// probe; the production payment runner is never constructed in verify mode.
export async function handleAuctionDispatch(request,{env,discoverDue,runExactRound}){
  const mode=workerMode(env), secret=env.CRON_SECRET;
  if(mode==='off'||typeof secret!=='string'||secret.length<32||
    request.method!=='GET'||new URL(request.url).search)return reply('unavailable',404);
  if(!timingSafeEqual(hash(request.headers.get('authorization')??''),hash('Bearer '+secret)))return reply('unavailable',404);
  try{
    const rows=await discoverDue(3);
    if(!Array.isArray(rows)||rows.length>3)return reply('review',503);
    const ids=new Set();
    for(const x of rows){
      if(typeof x?.roomId!=='string'||typeof x?.roundId!=='string'||
        !uuid.test(x.roomId)||!uuid.test(x.roundId)||ids.has(x.roundId))return reply('review',503);
      ids.add(x.roundId);
    }
    if(mode==='verify')return reply('verified_read_only');
    const results=await Promise.allSettled(rows.map(({roomId,roundId})=>runExactRound({roomId,roundId})));
    if(results.some(r=>r.status==='rejected'||['provider_or_store_pending','review'].includes(r.value?.state)))
      return reply('review',503);
    return reply('dispatched');
  }catch{return reply('review',503);}
}
