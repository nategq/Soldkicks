// Dormant signed-session room router. Never creates Stream, Stripe or DB state
// and is not imported by a route or Studio. Trusted ports return server reads.
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const platform='acct_1UhWcfL3kS8Xmdg8';
const account=x=>typeof x==='string'&&/^acct_[A-Za-z0-9]{4,120}$/.test(x)&&x!==platform;
const money=x=>Number.isSafeInteger(x)&&x>=500&&x<=1000000;
const outside=()=>({state:'unavailable',paymentsEnabled:false});
const actions={
  view:'action,roomId',prepare:'action,listingId,openingBidCents,roomId',
  start:'action,roomId,roundId',cancel:'action,roomId,roundId',
  end:'action,roomId',setup:'action,roomId,roundId',shipping:'action,roomId,roundId',
  bid:'action,roomId,roundId',
};
const hostActions=new Set(['prepare','start','cancel','end']);
const buyerActions=new Set(['setup','shipping','bid']);
const phases=new Set(['preparing','open','settling','paid','canceled','relisted','closed']);
const terminal=new Set(['paid','canceled','relisted','closed']);

export function buildOpenAuctionRoomRouting({verifiedActor,readRoom,readFrozenRound,readActorGrant,
  evaluateCurrentSeller,readOwnedQueuedSneaker}={}){
  const configured=[verifiedActor,readRoom,readFrozenRound,readActorGrant,evaluateCurrentSeller,
    readOwnedQueuedSneaker].every(fn=>typeof fn==='function');
  // Internal returns with sellerAccount are never HTTP payloads. The separate
  // attached route must use its scoped actor projection/transaction and omit them.
  return async input=>{
    if(!configured||!input||Array.isArray(input)||typeof input!=='object'||
       !Object.hasOwn(actions,input.action)||Object.keys(input).sort().join(',')!==actions[input.action]||
       !uuid(input.roomId)||('roundId' in input&&!uuid(input.roundId))||
       ('listingId' in input&&(!uuid(input.listingId)||!money(input.openingBidCents))))return outside();
    const {roomId,action}=input;
    try{
      const actor=await verifiedActor();
      if(!uuid(actor?.id)||actor.emailVerified!==true||actor.isAnonymous!==false)return outside();
      const room=await readRoom(roomId);
      if(room?.id!==roomId||!uuid(room?.ownerId)||room.kind!=='independent'||
         room.status!=='live'||room.moderated!==false||room.ordinaryAuctionPinned!==false)return outside();
      const host=actor.id===room.ownerId;
      if(hostActions.has(action)&&!host||buyerActions.has(action)&&host)return outside();
      const auction=await readFrozenRound({roomId});
      if(!auction&&(buyerActions.has(action)||'roundId' in input))return outside();
      if(auction&&(auction.roomId!==roomId||!uuid(auction.roundId)||!uuid(auction.listingId)||
          auction.sellerId!==room.ownerId||!account(auction.sellerAccount)||auction.immutable!==true||
          auction.kind!=='independent'||auction.commissionBasisPoints!==700||!phases.has(auction.state)||
          ('roundId' in input&&input.roundId!==auction.roundId)))return outside();

      if(!host){
        // A signed-in spectator may continue watching through the ordinary
        // room. No canonical controls/active consent state without exact grant.
        if(!auction)return outside();
        const grant=await readActorGrant({roomId,roundId:auction.roundId,actorId:actor.id});
        if(grant?.roomId!==roomId||grant.roundId!==auction.roundId||grant.actorId!==actor.id||
           grant.sellerId!==room.ownerId||grant.sellerAccount!==auction.sellerAccount||
           grant.kind!=='buyer'||grant.allowed!==true)return outside();
        if(action==='setup'&&(auction.state!=='preparing'||grant.maySetup!==true)||
           action==='shipping'&&(auction.state!=='preparing'||grant.cardReady!==true)||
           action==='bid'&&(auction.state!=='open'||grant.cardReady!==true||grant.shippingReady!==true))return outside();
      }
      if(action==='view')return {state:'eligible',role:host?'host':'buyer',roomId,
        ...(auction?{roundId:auction.roundId,roundState:auction.state}:{}),paymentsEnabled:false};
      // Stale/revoked seller eligibility must not block clearing an unstarted
      // preparation, but never offers cancellation of a published charge.
      if(action==='cancel'||action==='end'){
        if(action==='cancel'&&auction?.state!=='preparing'||
           action==='end'&&auction&&!terminal.has(auction.state)&&auction.state!=='preparing')return outside();
        return {state:'eligible',role:'host',roomId,...(auction?{roundId:auction.roundId}:{}),paymentsEnabled:false};
      }
      if(action==='prepare'){
        if(auction&&!terminal.has(auction.state))return outside();
        const listing=await readOwnedQueuedSneaker({listingId:input.listingId,sellerId:room.ownerId});
        if(listing?.id!==input.listingId||listing.sellerId!==room.ownerId||listing.kind!=='independent'||
           listing.status!=='queued'||listing.listingType!=='live_auction'||listing.physicalPhoto!==true||
           listing.official!==false||listing.dropship!==false||listing.moderated!==false)return outside();
      }
      if(action==='start'&&auction.state!=='preparing')return outside();
      const eligible=await evaluateCurrentSeller(room.ownerId);
      if(eligible?.state!=='eligible'||eligible.sellerId!==room.ownerId||!account(eligible.sellerAccount)||
         eligible.commissionBasisPoints!==700||(action!=='prepare'&&eligible.sellerAccount!==auction.sellerAccount))
        return outside();
      return {state:'eligible',role:host?'host':'buyer',roomId,sellerId:room.ownerId,
        sellerAccount:eligible.sellerAccount,commissionBasisPoints:700,paymentsEnabled:false,
        ...(action==='prepare'?{listingId:input.listingId,openingBidCents:input.openingBidCents}:{roundId:auction.roundId})};
    }catch{return outside();}
  };
}
