import {isAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';
import {isPrivateRehearsalRoom} from './soldkicks-auction-rehearsal-room.mjs';

export function rehearsalRoomDecision({scope,roomId,user}){
  if(!isPrivateRehearsalRoom(roomId)||!isAuctionPreviewScope(scope)||
     !user?.email_confirmed_at||user.is_anonymous)return null;
  if(user.id===scope.hostId)return {role:'host',action:'status',actorId:user.id};
  if(scope.buyerIds.includes(user.id))return {role:'viewer',action:'view',actorId:user.id};
  return null;
}
