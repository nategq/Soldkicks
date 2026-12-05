import {communityModeration,communityTextAllowed} from '@/lib/community-contract';
import {communityAdminClient,communityError,communityHandler,communityJson} from '@/lib/community-server';
import {RequestError} from '@/lib/server';

type Report={id:number;message_id:number;author_id:string;username?:string;body:string;message_body:string;created_at:string;resolved_at:string|null};
export const GET=(request:Request)=>communityHandler(request,async()=>{
  const {data,error}=await communityAdminClient().rpc('community_reports');
  communityError(error);
  const reports:Report[]=Array.isArray(data)?data:[];
  return {reports:reports.filter(x=>!x.resolved_at).map(x=>({id:String(x.id),messageId:String(x.message_id),
    authorId:x.author_id,username:x.username??'Community member',body:x.message_body,
    reason:x.body,createdAt:x.created_at}))};
},true);
export const POST=(request:Request)=>communityHandler(request,async(_client,user)=>{
  const a=communityModeration.parse(await communityJson(request));
  if('reason' in a&&a.reason&&!communityTextAllowed(a.reason))throw new RequestError('Enter a reason without links or private contact details.',400);
  const args=a.action==='remove'?{p_message:a.messageId}:a.action==='resolve'?{p_message:a.reportId}:
    {p_target:a.userId,p_minutes:a.durationMinutes,p_body:a.reason};
  const {error}=await communityAdminClient().rpc('community_moderate',{p_actor:user.id,p_action:a.action,...args});
  communityError(error);
  return {ok:true};
},true);
