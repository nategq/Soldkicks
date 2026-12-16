const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const states=new Set(['idle','preparing','open','closed','settling','paid','canceled','relisted','no_bid','review','ended']);
const id=value=>typeof value==='string'&&uuid.test(value);
const validCents=value=>Number.isSafeInteger(value)&&value>=500&&value<=1000000;
export const liveAuctionDurations=Object.freeze(/** @type {const} */ ([10,15,30,60]));
export const liveAuctionIncrements=Object.freeze(/** @type {const} */ ([100,200,300,400,500]));
export const liveAuctionTimerModes=Object.freeze(/** @type {const} */ (['sudden_death','anti_snipe']));

/** @param {unknown} raw */
export function parseAuctionDollarAmount(raw){
 if(typeof raw!=='string'||!/^\d{1,5}(?:\.\d{1,2})?$/.test(raw))return null;
 const [whole,fraction='']=raw.split('.');
 const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 return validCents(cents)?cents:null;
}

// The countdown estimate cannot move backwards when a poll takes a little
// longer. Only a new server close time can add time to an existing round.
/** @param {{serverClock:number,receivedAt:number}|null} previous @param {number} observed @param {number} receivedAt */
export function auctionClockAtReceipt(previous,observed,receivedAt){
 if(!previous)return observed;
 return Math.max(observed,previous.serverClock+Math.max(0,receivedAt-previous.receivedAt));
}

const label=value=>typeof value==='string'&&value.length>0&&value.length<=200?value:null;
export const multiSellerLiveRoomEndpoint='/api/live/direct-auction-multi-seller/room';
export const multiSellerLiveWinnerEndpoint='/api/live/direct-auction-multi-seller/winner-auth';

export function selectLiveAuctionSurface({pilot,multi,preview}){
 // Unknown routing or a conflicting lane never grants a legacy/fixed-price fallback.
 if(typeof pilot!=='boolean'||typeof multi!=='boolean'||(pilot&&multi))return 'unavailable';
 return multi?'multi':pilot?'pilot':preview?'preview':'legacy';
}

export function readMultiSellerLivePanel(input,{roomId,role,verification=false}){
 if(!id(roomId)||!['buyer','seller'].includes(role)||input?.roomId!==roomId||
    input.testMode!==false||input.role!==role||!states.has(input.state)||
    typeof input.payments!=='boolean'||typeof input.canBid!=='boolean')return null;
 if(verification?(input.verification!==true||input.state!=='preparing'||input.payments||input.canBid):input.verification===true)return null;
 const {state}=input,roundId=id(input.roundId)?input.roundId:null;
 if(['preparing','open','settling','paid'].includes(state)&&!roundId)return null;
 const clock=Date.parse(input.serverNow),end=Date.parse(input.endsAt);
 if(state==='open'&&(!Number.isFinite(clock)||!Number.isFinite(end)))return null;
 const nextCents=validCents(input.nextCents)?input.nextCents:null;
 const readyCount=Number.isSafeInteger(input.readyCount)&&input.readyCount>=0?input.readyCount:0;
 /** @type {{id:string,label:string}[]} */
 const lots=role==='seller'&&state==='idle'&&Array.isArray(input.lots)?input.lots.slice(0,100)
    .flatMap(l=>id(l?.id)&&label(l.label)?[{id:l.id,label:l.label}]:[]):[];
 const enhancedBidding=!verification&&input.enhancedBidding===true;
 const timerMode=enhancedBidding?(liveAuctionTimerModes.find(mode=>mode===input.timerMode)??null):null;
 const durationSeconds=timerMode?(liveAuctionDurations.find(seconds=>seconds===input.durationSeconds)??null):null;
 const incrementCents=enhancedBidding?(liveAuctionIncrements.find(cents=>cents===input.incrementCents)??null):null;
 const canBid=role==='buyer'&&input.payments===true&&input.canBid===true;
 const canCancel=role==='seller'&&input.payments===true&&Boolean(roundId)&&
  (state==='preparing'||state==='closed'&&input.startsAt===null);
 const sellerPaymentFailure=role==='seller'&&!verification&&(
   state==='closed'&&input.sellerPaymentFailure==='relist_pending'||
   state==='idle'&&input.sellerPaymentFailure==='relist_ready')?input.sellerPaymentFailure:null;
 return {roomId,role,state,roundId,sellerPaymentFailure,payments:input.payments,clock,end,nextCents,readyCount,lots,canBid,
  enhancedBidding,timerMode:durationSeconds?timerMode:null,durationSeconds,incrementCents,
  yourMaxCents:canBid&&enhancedBidding&&validCents(input.yourMaxCents)?input.yourMaxCents:null,
  leading:canBid&&enhancedBidding&&input.leading===true,
  listingLabel:label(input.listingLabel),canCancel,readyToBid:canBid&&input.readyToBid===true,
  cardReady:canBid&&input.cardReady===true,shippingReady:canBid&&input.shippingReady===true,
  winnerSeat:role==='buyer'&&state==='settling'&&input.winnerSeat===true,
  orderId:role==='buyer'&&state==='paid'&&id(input.orderId)?input.orderId:null};
}

export function auctionCheckoutUrl(raw){
 if(typeof raw!=='string')return null;
 try{
  const url=new URL(raw);
  return url.origin==='https://checkout.stripe.com'&&!url.username&&!url.password?url.href:null;
 }catch{return null;}
}

export function readMultiSellerWinnerChallenge(payload){
 if(!payload||Object.keys(payload).sort().join(',')!=='clientSecret,publishableKey,state,stripeAccount'||
    payload.state!=='authentication_required'||
    typeof payload.publishableKey!=='string'||!/^pk_live_[A-Za-z0-9]{16,}$/.test(payload.publishableKey)||
    typeof payload.stripeAccount!=='string'||!/^acct_[A-Za-z0-9]{4,120}$/.test(payload.stripeAccount)||
    typeof payload.clientSecret!=='string'||!/^pi_[A-Za-z0-9]{4,120}_secret_[A-Za-z0-9]{8,160}$/.test(payload.clientSecret))return null;
 return {clientSecret:payload.clientSecret,publishableKey:payload.publishableKey,stripeAccount:payload.stripeAccount};
}
