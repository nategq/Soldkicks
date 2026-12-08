// Dormant HTTP adapter; not imported by any Next.js route, scheduler or browser.
// Bind verified Supabase sessions + server-only capabilities before activation.
import {placeCanonicalAuctionBid,processMappedAuctionTick} from './soldkicks-live-direct-auction-pipeline.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const privateHeaders={'Cache-Control':'private, no-store','Vary':'Origin, Cookie, Sec-Fetch-Site'};
const knownBidStates=new Map([
  ['accepted',200],['sign_in_required',401],['invalid_bid',400],['unavailable',404],
  ['not_a_raise',409],['conflict',409],['verification_required',409],
  ['verification_pending',202],['review',503],
]);
const knownTickStates=new Map([
  ['invalid_round',400],['unavailable',404],['not_due',409],['no_bid',200],
  ['no_work',200],['await_signed_terminal',202],['buyer_authentication_pending',202],
  ['provider_or_store_pending',202],['provider_pending',202],['review',503],
]);
const json=(state,status)=>Response.json({state},{status,headers:privateHeaders});
const id=value=>typeof value==='string'&&uuid.test(value);
const result=(response,allowed)=>json(
  allowed.has(response?.state)?response.state:'pending',
  allowed.get(response?.state)??202,
);

async function exactPayload(request,keys){
  if(request.method!=='POST'||!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??''))return null;
  const reader=request.body?.getReader();
  if(!reader)return null;
  let size=0,raw='';
  const decoder=new TextDecoder('utf-8',{fatal:true});
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>2048){await reader.cancel();return null;}
      raw+=decoder.decode(value,{stream:true});
    }
    const data=JSON.parse(raw+decoder.decode());
    if(!data||Array.isArray(data)||typeof data!=='object'||Object.keys(data).sort().join(',')!==keys)return null;
    return data;
  }catch{return null;}
  finally{reader.releaseLock();}
}

export function createDirectAuctionEntry(bindings){
  // Dormant unless server code supplies every port. There is deliberately no
  // flag, environment fallback, Stripe initialization or legacy delegation.
  const ready=bindings?.mode==='isolated-fixture'&&!process.env.VERCEL_ENV&&[
    bindings.viewVerifiedSession,bindings.checkBidTradeAccess,bindings.authorizeSchedulerRequest,
    bindings.serviceRpc,bindings.loadBuyerConsent,bindings.holdProvider?.authorizeAndRelease,
    bindings.settlementStore?.openProviderAttempt,bindings.settlementStore?.bindIntent,
    bindings.provider?.createIntent,bindings.provider?.retrieveIntent,bindings.provider?.confirmIntent,
  ].every(fn=>typeof fn==='function')&&typeof bindings.origin==='string'&&
    /^https:\/\/[a-z0-9-]+\.soldkicks\.invalid$/.test(bindings.origin);
  return {
    async bid(request){
      if(!ready)return json('unavailable',404);
      if(request.headers.get('origin')!==bindings.origin||
        new URL(request.url).origin!==bindings.origin||
        ![null,'same-origin'].includes(request.headers.get('sec-fetch-site')))return json('forbidden',403);
      const body=await exactPayload(request,'amountCents,bidId,roomId,roundId');
      if(!body||![body.roomId,body.roundId,body.bidId].every(id)||
         !Number.isInteger(body.amountCents)||body.amountCents<50||body.amountCents>1000000)return json('invalid_bid',400);
      try{
        const account=await bindings.viewVerifiedSession();
        if(!id(account?.id)||account.emailVerified!==true)return json('sign_in_required',401);
        if(await bindings.checkBidTradeAccess({buyerId:account.id,roomId:body.roomId,roundId:body.roundId})!==true)
          return json('unavailable',404);
        return result(await placeCanonicalAuctionBid(body,{
          serviceRpc:bindings.serviceRpc,loadVerifiedViewer:async()=>account,
          loadBuyerConsent:bindings.loadBuyerConsent,holdProvider:bindings.holdProvider,
        }),knownBidStates);
      }catch{return json('review',503);}
    },
    async tick(request){
      if(!ready)return json('unavailable',404);
      if(request.headers.has('origin')||request.headers.has('cookie')||
         request.headers.has('sec-fetch-site')||new URL(request.url).origin!==bindings.origin)return json('forbidden',403);
      const body=await exactPayload(request,'roomId,roundId');
      if(!body||!id(body.roomId)||!id(body.roundId))return json('invalid_round',400);
      try{
        if(await bindings.authorizeSchedulerRequest(request,{roomId:body.roomId,roundId:body.roundId})!==true)
          return json('forbidden',403);
        return result(await processMappedAuctionTick(body,{
          serviceRpc:bindings.serviceRpc,settlementStore:bindings.settlementStore,provider:bindings.provider,
        }),knownTickStates);
      }catch{return json('pending',202);}
    },
  };
}
