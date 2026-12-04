import 'server-only';
import type {RestrictionDuration,RestrictionScope,RestrictionStatus} from './moderation-notice-policy';
import {StreamError} from '@stream-io/node-sdk';
import {releaseNow} from '@/lib/live-auction-payment';
import {admin,RequestError,video} from '@/lib/server';

export type MarketplaceModerationAction={
  action:'force_end'|'delete_chat'|'mute_chat'|'unmute_chat'|'suspend_live'|'restore_live'|'ban_account'|'unban_account';
  roomId?:string;targetUserId?:string;messageId?:string;reason:string;
};
type Actor={id:string;email?:string|null;email_confirmed_at?:string|null};
type PrivateRoomResult={roomId:string;remotePending:boolean;alreadyRemoteEnded:boolean;releaseListingIds:string[];
  protectedOrders:number;changed:boolean};
type RoomResult={roomId:string;remoteState:'ended'|'pending'|'not_required';protectedOrders:number};

export async function marketplaceAccountIsBanned(userId:string){
  const result=await admin().rpc('marketplace_account_is_banned',{p_user:userId});
  if(result.error)throw result.error;
  return result.data===true;
}

export async function assertMarketplaceCanBroadcast(userId:string){
  const result=await admin().rpc('marketplace_restriction_state',{p_user:userId});
  if(result.error)throw result.error;
  if(!result.data||result.data.account?.active||result.data.live?.active)
    throw new RequestError('Your account cannot broadcast. See Account Notices in your profile.',403);
}

type ModeratedStreamCall={
  get:()=>Promise<{call:{id:string;type:string;ended_at?:unknown}}>;
  end:()=>Promise<unknown>;
};

async function readStreamCall(roomId:string,call:ModeratedStreamCall){
  let response:{call:{id:string;type:string;ended_at?:unknown}};
  try{response=await call.get();}
  catch(error){
    if(error instanceof StreamError&&error.metadata.responseCode===404)return null;
    throw error;
  }
  if(response.call.id!==roomId||response.call.type!=='livestream')
    throw new Error('Stream response did not match its room');
  return response.call;
}

// Stream Node SDK CallApi.end is its server-side endCall operation. Its
// response has no ended state, so read the exact call again before reporting
// completion. Authentication/network errors never count as an ended call.
export async function verifyAndEndMarketplaceStream(roomId:string,call:ModeratedStreamCall){
  const current=await readStreamCall(roomId,call);
  if(!current||current.ended_at)return true;
  try{await call.end();}
  catch(error){
    // Another moderator could have ended the call during this request. Only a
    // verified follow-up may turn a failed vendor request into success.
    const latest=await readStreamCall(roomId,call);
    if(!latest||latest.ended_at)return true;
    throw error;
  }
  const latest=await readStreamCall(roomId,call);
  return !latest||Boolean(latest.ended_at);
}

export async function applyMarketplaceModeration(actor:Actor,action:MarketplaceModerationAction){
  const configured=process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if(!configured||!actor.email_confirmed_at||actor.email?.trim().toLowerCase()!==configured)
    throw new RequestError('Administrator authorization is required',403);
  if(action.messageId&&(!/^[1-9]\d{0,18}$/.test(action.messageId)||BigInt(action.messageId)>9223372036854775807n))
    throw new RequestError('Invalid live chat message',400);
  const reason=action.reason.trim();
  const client=admin();
  const stored=await client.rpc('moderate_live_marketplace',{
    p_actor:actor.id,p_admin_email:configured,p_action:action.action,p_reason:reason,
    p_room:action.roomId??null,p_target:action.targetUserId??null,p_message:action.messageId??null,
  });
  if(stored.error?.code==='P0001')throw new RequestError(stored.error.message,409);
  if(stored.error)throw stored.error;
  const result=stored.data as {auditId:string;roomResults:PrivateRoomResult[];changed:boolean;removedMessageId:string|null};
  if(!result?.auditId||!Array.isArray(result.roomResults))throw new Error('Moderation response unavailable');

  const roomResults=await completeModeratorRoomClosures(client,actor.id,configured,reason,result.roomResults);
  return {auditId:result.auditId,changed:result.changed,removedMessageId:result.removedMessageId,roomResults};
}

export async function applyTimedMarketplaceRestriction(actor:Actor,input:{
  userId:string;restriction:RestrictionScope;duration:RestrictionDuration|'lift';reason:string;
}){
  const configured=process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if(!configured||!actor.email_confirmed_at||actor.email?.trim().toLowerCase()!==configured)
    throw new RequestError('Administrator authorization is required',403);
  if(input.userId===actor.id)throw new RequestError('You cannot moderate your own admin account.',409);
  const client=admin();
  const reason=input.reason.trim();
  const stored=await client.rpc('set_marketplace_timed_restriction',{
    p_actor:actor.id,p_admin_email:configured,p_target:input.userId,p_restriction:input.restriction,
    p_duration:input.duration,p_reason:reason,
  });
  if(stored.error?.code==='P0001')throw new RequestError(stored.error.message,409);
  if(stored.error)throw stored.error;
  const result=stored.data as RestrictionStatus&{auditId:string;changed:boolean;roomResults:PrivateRoomResult[]};
  if(!result?.auditId||!Array.isArray(result.roomResults))throw new Error('Restriction response unavailable');
  const roomResults=await completeModeratorRoomClosures(client,actor.id,configured,reason,result.roomResults);
  return {auditId:result.auditId,changed:result.changed,active:result.active,startedAt:result.startedAt,
    expiresAt:result.expiresAt,permanent:result.permanent,roomResults};
}

async function completeModeratorRoomClosures(
  client:ReturnType<typeof admin>,actorId:string,configured:string,reason:string,rooms:PrivateRoomResult[],
){
  const roomResults:RoomResult[]=await Promise.all(rooms.map(async room=>{
    // This existing path only releases orphaned authorizations. It does not
    // capture, claim, refund, or modify any protected order.
    const released=Promise.allSettled(room.releaseListingIds.map(id=>releaseNow(id)));
    try{
      if(!room.remotePending)return {roomId:room.roomId,remoteState:room.alreadyRemoteEnded?'ended':'not_required',
        protectedOrders:room.protectedOrders};
      const call=video().video.call('livestream',room.roomId);
      if(!await verifyAndEndMarketplaceStream(room.roomId,call))
        return {roomId:room.roomId,remoteState:'pending',protectedOrders:room.protectedOrders};
      const confirmation=await client.rpc('confirm_marketplace_stream_end',{
        p_actor:actorId,p_admin_email:configured,p_room:room.roomId,p_reason:reason,
      });
      if(confirmation.error)throw confirmation.error;
      return {roomId:room.roomId,remoteState:'ended',protectedOrders:room.protectedOrders};
    }catch{
      console.warn('SoldKicks database room closed; Stream end still needs verification',{roomId:room.roomId});
      return {roomId:room.roomId,remoteState:'pending',protectedOrders:room.protectedOrders};
    }finally{await released;}
  }));
  return roomResults;
}
