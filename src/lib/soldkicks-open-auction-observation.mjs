// Separate read-only lane. No dependency on the static pilot or payments.
const knownScopes=new WeakSet();
const liveOrigin='https://soldkicks.com';
const liveDatabase='https://aloahvgxogdhyflipppr.supabase.co';
const sandboxDatabase='https://uorfkmptxsgwdkezacyc.supabase.co';
const path='/api/live/open-seller-auction/observe';
const phases=new Set(['preparing','expired','retired']);
const id=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','Vary':'Origin, Cookie, Sec-Fetch-Site'};
const unavailable=()=>({state:'unavailable'});
const unavailableHttp=()=>Response.json(unavailable(),{status:404,headers});

export function readOpenAuctionObservationScope(env=process.env){
  if(env.SOLDKICKS_OPEN_AUCTION_OBSERVATION_MODE!=='read-only'||
     ![undefined,'closed'].includes(env.SOLDKICKS_OPEN_AUCTION_PAID_MODE))return null;
  let origin=null;
  if(env.VERCEL_ENV==='production'&&env.NEXT_PUBLIC_APP_URL===liveOrigin&&env.NEXT_PUBLIC_SUPABASE_URL===liveDatabase)
    origin=liveOrigin;
  if(env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF==='soldkicks-open-seller-auctions'&&
    /^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA??'')&&/^soldkicks-[a-z0-9]{8,12}-extra-a4a9\.vercel\.app$/.test(env.VERCEL_URL??'')&&
    env.STRIPE_MODE==='test'&&env.NEXT_PUBLIC_SUPABASE_URL===sandboxDatabase&&
    env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY!=='approved'&&env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE!=='live'&&
    env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE!=='drain')origin='https://'+env.VERCEL_URL;
  if(!origin)return null;
  const scope=Object.freeze({origin});knownScopes.add(scope);return scope;
}

export function parseOpenAuctionObservationLocator(params){
  if(!(params instanceof URLSearchParams))return null;
  const keys=[...params.keys()].sort().join(',');
  if(keys!=='roomId'&&keys!=='roomId,roundId')return null;
  const roomId=params.get('roomId'),roundId=params.get('roundId');
  return id(roomId)&&(roundId===null||id(roundId))?{roomId,roundId}:null;
}

export function projectOpenAuctionObservation(row,locator){
  if(!id(locator?.roomId)||(locator.roundId!==null&&!id(locator.roundId))||
     row?.roomId!==locator.roomId||!id(row.roundId)||(locator.roundId!==null&&row.roundId!==locator.roundId)||
     !phases.has(row.state)||typeof row.serverNow!=='string'||!Number.isFinite(Date.parse(row.serverNow))||
     row.startsAt!==null||row.endsAt!==null||row.canBid!==false||row.readyToBid!==false||
     !Number.isSafeInteger(row.openingCents)||row.openingCents<500||row.openingCents>1000000)return null;
  return {roomId:row.roomId,roundId:row.roundId,state:row.state,serverNow:new Date(row.serverNow).toISOString(),
    openingCents:row.openingCents,startsAt:null,endsAt:null,canBid:false,readyToBid:false,paymentsEnabled:false};
}

/** @param {{scope?: object|null, viewer?: (()=>Promise<{id:string,emailVerified:boolean,isAnonymous:boolean}|null>)|null,
 * readActor?: ((args:{roomId:string,roundId:string|null,actorId:string})=>Promise<unknown>)|null}} [ports] */
export function buildOpenAuctionObservation({scope=null,viewer=null,readActor=null}={}){
  const enabled=knownScopes.has(scope)&&typeof viewer==='function'&&typeof readActor==='function';
  async function observe(locator){
    if(!enabled||!id(locator?.roomId)||(locator.roundId!==null&&!id(locator.roundId)))return null;
    try{
      const x=await viewer();
      if(!id(x?.id)||x.emailVerified!==true||x.isAnonymous!==false)return null;
      const row=await readActor({roomId:locator.roomId,roundId:locator.roundId,actorId:x.id});
      return projectOpenAuctionObservation(row,locator);
    }catch{return null;}
  }
  return {observe,async get(request){
    if(!enabled||request.method!=='GET')return unavailableHttp();
    const url=new URL(request.url),origin=request.headers.get('origin');
    if(url.origin!==scope.origin||url.pathname!==path||(origin&&origin!==scope.origin)||
       ![null,'same-origin'].includes(request.headers.get('sec-fetch-site')))return unavailableHttp();
    const locator=parseOpenAuctionObservationLocator(url.searchParams);
    if(!locator)return unavailableHttp();
    const x=await observe(locator);
    return x?Response.json(x,{headers}):unavailableHttp();
  }};
}
