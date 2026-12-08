// Unwired fixture-only adapter for the canonical host transaction. Even the
// correctly-shaped production request is unavailable: no route imports this.
const id=x=>typeof x==='string'&&/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(x);
const acct=x=>typeof x==='string'&&/^acct_[a-zA-Z0-9]{4,120}$/.test(x)&&x!=='acct_1UhWcfL3kS8Xmdg8';
const shapes={open_broadcast:['roomId'],prepare:['listingId','openingBidCents','roomId'],
  start:['roomId','roundId'],cancel:['roomId','roundId'],end_broadcast:['roomId'],status:['roomId']};
const safeStates=new Set(['live','preparing','existing_preparation','awaiting_buyers','open','claimed','no_bid',
  'canceled','ended','auction_in_progress','preparation_expired','unavailable']);

export function createPilotAuctionHost(ports){
  return async (operation,body)=>{
    if(ports?.mode!=='isolated-fixture'||process.env.VERCEL_ENV||
        typeof ports.authenticatedBoundPilot!=='function'||typeof ports.serviceRpc!=='function')
      return {state:'unavailable'};
    if(!Object.hasOwn(shapes,operation)||!body||Array.isArray(body)||typeof body!=='object'||
        Object.keys(body).sort().join(',')!==shapes[operation].join(',')||!id(body.roomId)||
        ('roundId' in body&&!id(body.roundId))||('listingId' in body&&!id(body.listingId))||
        ('openingBidCents' in body&&(!Number.isInteger(body.openingBidCents)||
          body.openingBidCents<500||body.openingBidCents>1000000)))return {state:'unavailable'};
    // Live provider reads, exact pilot identity, signed first-party session and
    // marketplace restrictions are responsibilities of the trusted adapter.
    // Never disclose account/actor/ready-buyer identities to browser responses.
    const h=await ports.authenticatedBoundPilot({roomId:body.roomId,operation});
    if(h?.emailVerified!==true||!id(h.actorId)||!acct(h.sellerAccount)||
       ![h.invitedBuyerA,h.invitedBuyerB].every(id)||new Set([h.actorId,h.invitedBuyerA,h.invitedBuyerB]).size!==3)
      return {state:'unavailable'};
    const x=await ports.serviceRpc('soldkicks_auction_pilot_host',{
      p_operation:operation,p_actor:h.actorId,p_account:h.sellerAccount,p_room:body.roomId,
      p_round:body.roundId??null,p_listing:body.listingId??null,p_opening:body.openingBidCents??null,
      p_buyer_a:operation==='open_broadcast'?h.invitedBuyerA:null,
      p_buyer_b:operation==='open_broadcast'?h.invitedBuyerB:null});
    if(!safeStates.has(x?.state))return {state:'unavailable'};
    return {state:x.state,
      ...(id(x.roomId)?{roomId:x.roomId}:{}),...(id(x.roundId)?{roundId:x.roundId}:{}),
      ...(id(x.listingId)?{listingId:x.listingId}:{}),
      ...(typeof x.openedAt==='string'&&Number.isFinite(Date.parse(x.openedAt))?{openedAt:x.openedAt}:{}),
      ...(typeof x.closesAt==='string'&&Number.isFinite(Date.parse(x.closesAt))?{closesAt:x.closesAt}:{}),
      ...(x.requiredCount===2?{requiredCount:2}:{}),
      ...([0,1,2].includes(x.readyCount)?{readyCount:x.readyCount}:{}),
      ...(Number.isInteger(x.openingBidCents)&&x.openingBidCents>=500&&x.openingBidCents<=1000000
        ?{openingBidCents:x.openingBidCents}:{})};
  };
}
