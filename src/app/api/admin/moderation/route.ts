import {z} from 'zod';
import {endpoint,RequestError,viewer} from '@/lib/server';
import {adminModerationChatPage,adminModerationListingsPage,adminModerationRoomPage} from '@/lib/admin-moderation-reads';
import {postOfficialLiveWarning} from '@/lib/admin-live-warning';
import {restrictionDurations,restrictionScopes} from '@/lib/moderation-notice-policy';
import {applyMarketplaceModeration,applyTimedMarketplaceRestriction} from '@/lib/marketplace-moderation';
import {moderateListingTakedown} from '@/lib/listing-moderation';

const id=z.uuid();
const reason=z.string().trim().min(3).max(240).refine(text=>!/\p{Cc}/u.test(text));
const cursor=z.string().regex(/^(?:0|[1-9]\d{0,4})$/).optional();
const msgId=z.union([z.number().int().positive().max(Number.MAX_SAFE_INTEGER).transform(String),
  z.string().regex(/^[1-9]\d{0,18}$/)]).refine(v=>BigInt(v)<=9223372036854775807n);
const actions=z.discriminatedUnion('action',[
  z.object({action:z.literal('rooms'),cursor}).strict(),
  z.object({action:z.literal('chat'),roomId:id,cursor}).strict(),
  z.object({action:z.literal('listings'),query:z.string().trim().max(80).optional(),cursor}).strict(),
  z.object({action:z.literal('remove_listing'),listingId:id,reason}).strict(),
  z.object({action:z.literal('end_room'),roomId:id,reason}).strict(),
  z.object({action:z.literal('warn_live'),roomId:id,reason,warningAudience:z.enum(['host','room'])}).strict(),
  z.object({action:z.literal('set_restriction'),userId:id,restriction:z.enum(restrictionScopes),
    duration:z.enum([...restrictionDurations,'lift']),reason,roomId:id.optional()}).strict(),
  z.object({action:z.literal('delete_chat'),roomId:id,messageId:msgId,reason}).strict(),
  z.object({action:z.enum(['mute_user','unmute_user']),userId:id,roomId:id,reason}).strict(),
  z.object({action:z.enum(['ban_user','unban_user','suspend_live','restore_live']),userId:id,roomId:id.optional(),reason}).strict(),
]);
const moderation=endpoint(async request=>{
  const actor=await viewer();
  const allowed=process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if(!allowed||!actor?.email_confirmed_at||actor.email?.toLowerCase()!==allowed)
    throw new RequestError('Moderator access required.',403);

  const input=actions.parse(await request.json());
  if(input.action==='rooms')return adminModerationRoomPage(input.cursor);
  if(input.action==='chat')return adminModerationChatPage(input.roomId,input.cursor);
  if(input.action==='listings')return adminModerationListingsPage(input.query,input.cursor);
  if(input.action==='remove_listing'){
    const result=await moderateListingTakedown({actorId:actor.id,listingId:input.listingId,reason:input.reason});
    return {ok:true,...result};
  }
  if(input.action==='warn_live'){
    const result=await postOfficialLiveWarning({actorId:actor.id,roomId:input.roomId,reason:input.reason,audience:input.warningAudience});
    return {ok:true,...result};
  }
  const target='userId' in input?input.userId:undefined;
  if(target===actor.id)throw new RequestError('You cannot moderate your own admin account.',409);
  if(input.action==='set_restriction')return {ok:true,...await applyTimedMarketplaceRestriction(actor,input)};
  const action={
    end_room:'force_end',delete_chat:'delete_chat',mute_user:'mute_chat',unmute_user:'unmute_chat',
    ban_user:'ban_account',unban_user:'unban_account',suspend_live:'suspend_live',restore_live:'restore_live',
  } as const;
  const result=await applyMarketplaceModeration(actor,{
    action:action[input.action],roomId:input.roomId,targetUserId:target,
    messageId:'messageId' in input?input.messageId:undefined,reason:input.reason,
  });
  return {ok:true,...result};
});
export async function POST(request:Request){
  const response=await moderation(request);
  response.headers.set('Cache-Control','private, no-store');
  return response;
}
