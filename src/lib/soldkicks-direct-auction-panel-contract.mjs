// Browser contract only. No route, navigation, mode flag, or payment SDK.
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const id=value=>typeof value==='string'&&uuid.test(value);
const states=new Set(['preparing','open','closed','settling','paid','canceled','relisted']);
const cents=value=>Number.isSafeInteger(value)&&value>=50&&value<=1000000;

/** @typedef {{roomId:string,roundId:string,bidId:string,amountCents:number}} BidRequest */

export function directAuctionViewRequest(roomId){
  return id(roomId)?'/api/live/direct-auction?roomId='+encodeURIComponent(roomId):null;
}

export function readDirectAuctionView(payload,roomId){
  if(!id(roomId)||payload?.roomId!==roomId||!id(payload.roundId)||
      !states.has(payload.state)||!Number.isFinite(Date.parse(payload.serverNow))||
      typeof payload.canBid!=='boolean'||typeof payload.readyToBid!=='boolean')return null;
  const clock=Date.parse(payload.serverNow), start=Date.parse(payload.startsAt), end=Date.parse(payload.endsAt);
  if(payload.state==='open'&&(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||!cents(payload.nextCents)))return null;
  // Pick only the browser projection. Never reflect opaque provider, buyer or worker IDs.
  return {roomId,roundId:payload.roundId,state:payload.state,clock,start,end,
    nextCents:cents(payload.nextCents)?payload.nextCents:null,
    readyToBid:payload.readyToBid,canBid:payload.canBid,
    ...(typeof payload.cardReady==='boolean'?{cardReady:payload.cardReady}:{}),
    ...(typeof payload.shippingReady==='boolean'?{shippingReady:payload.shippingReady}:{}),
    ...(Number.isSafeInteger(payload.readyCount)&&payload.readyCount>=0&&payload.readyCount<=1000?{readyCount:payload.readyCount}:{}),
    ...([1,2].includes(payload.requiredCount)?{requiredCount:payload.requiredCount}:{})};
}

export function auctionMillisecondsLeft(view,elapsed){
  return view?.state==='open'&&Number.isFinite(elapsed)&&elapsed>=0
    ?Math.max(0,view.end-view.clock-elapsed):null;
}

/** @param {BidRequest|null} [prior] @param {()=>string} [createId] @returns {BidRequest|null} */
export function makeDirectAuctionBid(view,elapsed,amountCents,prior=null,createId=()=>crypto.randomUUID()){
  if(!view?.canBid||!view.readyToBid||view.state!=='open'||view.clock+elapsed<view.start||
      !(auctionMillisecondsLeft(view,elapsed)>0)||!cents(view.nextCents)||!cents(amountCents)||amountCents<view.nextCents)return null;
  const bidId=prior?.roomId===view.roomId&&prior.roundId===view.roundId&&prior.amountCents===amountCents
    ?prior.bidId:createId();
  if(!id(view.roomId)||!id(view.roundId)||!id(bidId))return null;
  return {roomId:view.roomId,roundId:view.roundId,bidId,amountCents};
}
