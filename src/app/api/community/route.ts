import {z} from 'zod';
import {communityPhotoWriter} from '@/lib/community-photo';
import {RequestError} from '@/lib/server';
import {communityAction,communityTextAllowed,optionalCommunityCursor} from '@/lib/community-contract';
import {communityAdminBadge,communityError,communityHandler,communityJson,communityViewerRole,currentCommunityListings} from '@/lib/community-server';

type ChatRow={id:number;body:string;author_id:string;username:string;role:'buyer'|'seller'|'admin';reply_to:number|null;listing_id:string|null;created_at:string;reactions:Record<string,{count:number;active:boolean}>};
export const GET=(request:Request)=>communityHandler(request,async(client,user)=>{
  const url=new URL(request.url);
  const before=optionalCommunityCursor.parse(url.searchParams.get('before')??undefined);
  const limit=z.coerce.number().int().min(1).max(100).parse(url.searchParams.get('limit')??25);
  const [page,viewerRole]=await Promise.all([
    client.rpc('community_messages',{p_before:before??null,p_limit:limit}),
    communityViewerRole(client,user),
  ]);
  communityError(page.error);
  const rows:Array<ChatRow>=Array.isArray(page.data)?page.data:[];
  const photoEnabled=Boolean(communityPhotoWriter());
  const [listings,adminBadge,photos]=await Promise.all([
    currentCommunityListings(client,[...new Set(rows.flatMap(row=>row.listing_id?[row.listing_id]:[]))]),
    communityAdminBadge([...new Set(rows.map(row=>row.author_id))]),
    photoEnabled&&rows.length?client.rpc('community_visible_photo_ids',{p_ids:rows.map(row=>row.id)}):null,
  ]);
  const approvedPhotos=new Set(Array.isArray(photos?.data)?photos.data.map(String):[]);
  return {photoEnabled,viewerId:user.id,viewerRole,nextCursor:rows.length===limit?String(rows[rows.length-1].id):null,
    messages:rows.map(row=>{
      const entries=Object.entries(row.reactions??{});
      return {id:String(row.id),body:row.body,createdAt:row.created_at,
        author:{id:row.author_id,username:row.username,role:(row.author_id===adminBadge||row.author_id===user.id&&viewerRole==='admin')?'admin':row.role},
        replyTo:row.reply_to==null?null:String(row.reply_to),reactions:Object.fromEntries(entries.map(([emoji,info])=>[emoji,info.count])),
        hasPhoto:approvedPhotos.has(String(row.id)),myReactions:entries.filter(([,info])=>info.active).map(([emoji])=>emoji),listing:row.listing_id?listings.get(row.listing_id)??null:null};
    })};
});
export const POST=(request:Request)=>communityHandler(request,async(client)=>{
  const a=communityAction.parse(await communityJson(request));
  if(a.action==='send'&&!a.body&&!a.listingId)throw new RequestError('Write a message or choose a listing.',400);
  if((a.action==='send'&&!communityTextAllowed(a.body))||(a.action==='report'&&!communityTextAllowed(a.reason)))
    throw new RequestError('Do not include links or private contact details. Use Share Listing for SoldKicks products.',400);
  if(a.action==='send'&&a.listingId&&!(await currentCommunityListings(client,[a.listingId])).has(a.listingId))
    throw new RequestError('That listing is no longer available to share.',409);
  const args=a.action==='send'?{p_action:'send',p_body:a.body,p_message:a.replyTo,p_listing:a.listingId}:
    a.action==='react'?{p_action:'react',p_message:a.messageId,p_emoji:a.emoji,p_active:a.active}:
    a.action==='report'?{p_action:'report',p_message:a.messageId,p_body:a.reason}:
    {p_action:a.active?'block':'unblock',p_target:a.userId};
  const {error}=await client.rpc('community_act',args);
  communityError(error);
  return {ok:true};
});
