import {isAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';

const id=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const hostOperations=new Set(['open_broadcast','prepare','start','cancel','end_broadcast','status']);
const buyerOperations=new Set(['setup','verify','shipping','bid']);
export function buildHostedAuctionPreviewHost({scope,rpc}){
  if(!isAuctionPreviewScope(scope)||typeof rpc!=='function')throw Error('Auction rehearsal host is unavailable');
  function bind(a){
    if(!id(a?.roomId)||a.hostId!==scope.hostId||a.sellerAccountId!==scope.sellerAccountId||
       !(a.actorId===scope.hostId||scope.buyerIds.includes(a.actorId)))return null;
    return {p_room:a.roomId,p_actor:a.actorId,p_host:scope.hostId,p_account:scope.sellerAccountId};
  }
  return {
    async checkRoomAccess(a){
      const b=bind(a);
      if(!b||!(a.action==='view'||hostOperations.has(a.action)||buyerOperations.has(a.action))||
         (hostOperations.has(a.action)&&a.actorId!==scope.hostId)||
         (buyerOperations.has(a.action)&&!scope.buyerIds.includes(a.actorId)))return false;
      return await rpc('soldkicks_auction_preview_check_room_access',{...b,p_action:a.action})===true;
    },
    async host(a){
      const b=bind(a);
      if(!b||a.actorId!==scope.hostId||!hostOperations.has(a.action))return {state:'unavailable'};
      return await rpc('soldkicks_auction_preview_pilot_host',{
        ...b,p_operation:a.action,p_round:a.roundId??null,p_listing:a.listingId??null,p_opening:a.openingBidCents??null,
      });
    },
  };
}
