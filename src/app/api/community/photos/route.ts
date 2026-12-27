import {z} from 'zod';
import {RequestError} from '@/lib/server';
import {communityId,communityPhase12FeatureEnabled,communityRoom,communityTextAllowed,DEFAULT_COMMUNITY_ROOM} from '@/lib/community-contract';
import {communityError,communityHandler,communityJson} from '@/lib/community-server';
import {communityPhotoWriter,normalizeCommunityPhoto,photoInputLimit} from '@/lib/community-photo';

const maxBase64=Math.ceil(photoInputLimit/3)*4;
// Room is validated like the text route (unknown rooms are a 400, omission
// defaults to Lounge), but there is no room-aware photo RPC yet: neither the
// live community_send_photo nor the Phase 12 release candidate stamps a
// room. So with the rooms gate on, a non-Lounge photo is refused rather
// than silently misfiled into Lounge; flag off, behavior is unchanged.
const input=z.object({body:z.string().trim().max(500),replyTo:communityId.optional(),room:communityRoom.default(DEFAULT_COMMUNITY_ROOM),image:z.string().min(16).max(maxBase64)}).strict();
export const runtime='nodejs';
export const POST=(request:Request)=>communityHandler(request,async(client,user)=>{
  const writer=communityPhotoWriter();
  if(!writer)throw new RequestError('Photo sharing is not available.',404);
  const access=await client.rpc('community_can_receive');
  communityError(access.error);
  if(access.data!==true)throw new RequestError('This action is not available for this account.',403);
  const data=input.parse(await communityJson(request,maxBase64+4096));
  if(!communityTextAllowed(data.body))throw new RequestError('Do not include links or private contact details.',400);
  if(data.room!==DEFAULT_COMMUNITY_ROOM&&communityPhase12FeatureEnabled('rooms'))
    throw new RequestError('Photo sharing is not available in this room yet.',409);
  const permit=await client.rpc('community_photo_attempt');
  communityError(permit.error);
  const normalized=await normalizeCommunityPhoto(data.image);
  const {error}=await writer.rpc('community_send_photo',{p_actor:user.id,p_body:data.body,p_reply:data.replyTo??null,p_photo:normalized});
  communityError(error);
  return {ok:true};
});
export const GET=(request:Request)=>communityHandler(request,async(client)=>{
  if(!communityPhotoWriter())throw new RequestError('Photo sharing is not available.',404);
  const id=communityId.parse(new URL(request.url).searchParams.get('id'));
  const {data,error}=await client.rpc('community_get_photo',{p_message:id});
  communityError(error);
  if(typeof data!=='string'||!data)throw new RequestError('Photo not found.',404);
  return new Response(new Uint8Array(Buffer.from(data,'base64')),{headers:{
    'Content-Type':'image/webp','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
  }});
});
