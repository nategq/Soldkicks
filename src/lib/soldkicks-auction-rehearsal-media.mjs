import {rehearsalRoomId} from './soldkicks-auction-rehearsal-room.mjs';
export const rehearsalMediaRequest=Object.freeze({roomId:rehearsalRoomId});
export const rehearsalStreamEndpoint='/api/internal/auction-preview-stream';
export function parseRehearsalStreamIdentity(x,role){
  if(x?.state!=='ready'||x.callType!=='livestream'||typeof x.apiKey!=='string'||
     !/^[A-Za-z0-9]{6,100}$/.test(x.apiKey)||typeof x.token!=='string'||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(x.token)||
     x.callId!==rehearsalRoomId||
     typeof x.userId!=='string'||!(/^[a-f0-9-]{36}$/.test(x.userId))||
     typeof x.canPublish!=='boolean'||x.canPublish!==(role==='host')||
     !['host','viewer'].includes(role))return null;
  return {apiKey:x.apiKey,token:x.token,callType:'livestream',callId:x.callId,userId:x.userId,canPublish:x.canPublish};
}

export const rehearsalChatEndpoint='/api/live/direct-auction/chat';
export function readRehearsalChatMessage(m){
  const id=typeof m?.id==='number'&&Number.isSafeInteger(m.id)&&m.id>0?String(m.id):m?.id;
  if(!['host','buyer-1','buyer-2'].includes(m?.role)||typeof id!=='string'||!/^\d{1,19}$/.test(id)||
     typeof m.text!=='string'||!m.text.trim()||m.text.length>300||
     typeof m.createdAt!=='string'||!Number.isFinite(Date.parse(m.createdAt)))return null;
  return {id,role:m.role,text:m.text};
}
export function readRehearsalChat(x){
  if(!Array.isArray(x?.messages)||x.messages.length>50)return null;
  const result=[];
  const seen=new Set();
  for(const raw of x.messages){
    const m=readRehearsalChatMessage(raw);
    if(!m||seen.has(m.id))return null;
    seen.add(m.id);
    result.push(m);
  }
  return result;
}
