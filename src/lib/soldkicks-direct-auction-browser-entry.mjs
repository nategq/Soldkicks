import {isLiveAuctionBrowserScope} from './soldkicks-live-direct-auction-browser-scope.mjs';
// Candidate browser boundary. Only a verified dedicated Preview scope or an
// isolated fixture can supply ports. Production never enables this module.
import {readDirectAuctionView} from './soldkicks-direct-auction-panel-contract.mjs';

const id=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const v='soldkicks-direct-auction-card-v1';
const shape={
  enroll:'action,roomId',
  bid:'action,amountCents,bidId,roomId,roundId',setup:'action,consentVersion,roomId,roundId',
  verify:'action,roomId,roundId',shipping:'action,address,roomId,roundId',prepare:'action,listingId,openingBidCents,roomId',
  start:'action,roomId,roundId',cancel:'action,roomId,roundId',
  open_broadcast:'action,roomId',end_broadcast:'action,roomId',status:'action,roomId',
};
const hostStates=new Set(['live','preparing','existing_preparation','awaiting_buyers','open','claimed','no_bid',
  'canceled','ended','auction_in_progress','preparation_expired']);
const bidStates=new Set(['accepted','verification_pending','verification_required','not_a_raise','conflict','review']);
const cardStates=new Set(['ready','pending','not_ready']);
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','Vary':'Origin, Cookie, Sec-Fetch-Site'}});
const unavailable=()=>json({state:'unavailable'},404);
const cents=x=>Number.isSafeInteger(x)&&x>=50&&x<=1000000;
function strip(input){const body={...input};delete body.action;return body;}

export function validShipTo(x){
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join(',')!=='address,name')return false;
  const street=x.address;
  if(!street||typeof street!=='object'||Array.isArray(street)||
     !['city,country,line1,postal_code,state','city,country,line1,line2,postal_code,state'].includes(Object.keys(street).sort().join(',')))return false;
  const text=(value,max)=>typeof value==='string'&&value.length<=max&&value.trim().length>0&&!/[\x00-\x1f\x7f]/.test(value);
  return street.country==='US'&&text(x.name,100)&&text(street.line1,100)&&text(street.city,80)&&
      (!Object.hasOwn(street,'line2')||text(street.line2,100))&&
      typeof street.state==='string'&&/^[A-Z]{2}$/.test(street.state)&&
      typeof street.postal_code==='string'&&/^\d{5}(-\d{4})?$/.test(street.postal_code);
}

async function readJson(request){
  const reader=request.body?.getReader();
  if(!reader||!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??''))return null;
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
    return JSON.parse(raw+decoder.decode());
  }catch{return null;}
  finally{reader.releaseLock();}
}

export function buildDirectAuctionBrowserEntry(ports){
  const isolatedFixture=ports?.mode==='isolated-fixture'&&!process.env.VERCEL_ENV&&
    /^https:\/\/[a-z0-9-]+\.soldkicks\.invalid$/.test(ports.origin);
  const hostedSandbox=ports?.mode==='hosted-sandbox'&&process.env.VERCEL_ENV==='preview'&&
    process.env.VERCEL_GIT_COMMIT_REF==='soldkicks-dormant-auction-timer-settlement'&&
    ports.origin==='https://'+process.env.VERCEL_URL&&/^https:\/\/soldkicks-[a-z0-9-]+\.vercel\.app$/.test(ports.origin);
  const production=isLiveAuctionBrowserScope(ports?.liveScope)&&ports.origin===ports.liveScope.origin&&typeof ports.enroll==='function';
  const enabled=(isolatedFixture||hostedSandbox||production)&&
    [ports.viewer,ports.authorize,ports.view,ports.bid,ports.host,ports.shipping,ports.buyerSetup?.start,ports.buyerSetup?.verify]
      .every(fn=>typeof fn==='function');
  return async request=>{
    if(!enabled)return unavailable();
    const url=new URL(request.url);
    const fetchSite=request.headers.get('sec-fetch-site');
    const origin=request.headers.get('origin');
    if(url.origin!==ports.origin||![null,'same-origin'].includes(fetchSite)||
       (origin&&origin!==ports.origin)||(request.method==='POST'&&origin!==ports.origin))
      return json({state:'forbidden'},403);
    if(!['GET','POST'].includes(request.method))return json({state:'unavailable'},405);
    try{
      const session=await ports.viewer();
      if(!id(session?.id)||session.emailVerified!==true)return json({state:'sign_in_required'},401);
      if(request.method==='GET'){
        const roomId=url.searchParams.get('roomId');
        if([...url.searchParams.keys()].join(',')!=='roomId'||!id(roomId))return unavailable();
        const actor={actorId:session.id,roomId};
        if(await ports.authorize({...actor,action:'view'})!==true)return unavailable();
        const x=await ports.view(actor);
        const view=readDirectAuctionView(x,roomId);
        return view?json({roomId,roundId:view.roundId,state:view.state,serverNow:new Date(view.clock).toISOString(),
          startsAt:Number.isFinite(view.start)?new Date(view.start).toISOString():null,
          endsAt:Number.isFinite(view.end)?new Date(view.end).toISOString():null,
          canBid:view.canBid,readyToBid:view.readyToBid,nextCents:view.nextCents,
          ...(typeof view.cardReady==='boolean'?{cardReady:view.cardReady}:{}),
          ...(typeof view.shippingReady==='boolean'?{shippingReady:view.shippingReady}:{}),
          ...(view.readyCount!==undefined?{readyCount:view.readyCount}:{}),
          ...(view.requiredCount!==undefined?{requiredCount:view.requiredCount}:{})}):unavailable();
      }
      const b=await readJson(request);
      if(!b||Array.isArray(b)||typeof b!=='object'||!Object.hasOwn(shape,b.action)||
         Object.keys(b).sort().join(',')!==shape[b.action]||!id(b.roomId)||
         ('roundId' in b&&!id(b.roundId))||('listingId' in b&&!id(b.listingId))||
         ('bidId' in b&&!id(b.bidId))||('amountCents' in b&&!cents(b.amountCents))||
         ('openingBidCents' in b&&(!cents(b.openingBidCents)||b.openingBidCents<500))||
         ('consentVersion' in b&&b.consentVersion!==v)||('address' in b&&!validShipTo(b.address)))return json({state:'invalid_request'},400);
      const actor={actorId:session.id,roomId:b.roomId,...(b.roundId?{roundId:b.roundId}:{})};
      if(await ports.authorize({...actor,action:b.action})!==true)return unavailable();
      if(b.action==='enroll'){
        if(!production)return unavailable();
        return await ports.enroll(actor)===true?json({state:'enrolled'}):unavailable();
      }
      if(b.action==='shipping'){
        return await ports.shipping({...strip(b),buyerId:actor.actorId})===true?json({state:'saved'}):unavailable();
      }
      if(b.action==='bid'){
        const x=await ports.bid({...strip(b),buyerId:actor.actorId});
        return bidStates.has(x?.state)?json({state:x.state},x.state==='accepted'?200:409):unavailable();
      }
      if(b.action==='setup'||b.action==='verify'){
        const a={...strip(b),buyerId:actor.actorId};
        const x=await (b.action==='setup'?ports.buyerSetup.start(a):ports.buyerSetup.verify(a));
        if(b.action==='setup'&&x?.state==='setup'&&typeof x.url==='string'){
          const target=new URL(x.url);
          if(target.origin==='https://checkout.stripe.com'&&!target.username&&!target.password)
            return json({state:'setup',url:target.href});
        }
        return cardStates.has(x?.state)?json({state:x.state}):unavailable();
      }
      const h=await ports.host(b.action,strip(b),actor.actorId);
      if(!hostStates.has(h?.state)||(h.roomId!==undefined&&h.roomId!==b.roomId)||
         (b.roundId&&h.roundId!==undefined&&h.roundId!==b.roundId))return unavailable();
      return json({state:h.state,...(id(h.roundId)?{roundId:h.roundId}:{}),
        ...([0,1,2].includes(h.readyCount)?{readyCount:h.readyCount}:{})});
    }catch{return json({state:'review'},503);}
  };
}
