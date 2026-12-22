import {z} from 'zod';
import {communityTextAllowed} from '@/lib/community-contract';
import {communityJson} from '@/lib/community-server';
import {footwearCommunityEnabled} from '@/lib/footwear-community-environment';
import {db,RequestError,validRequestOrigin} from '@/lib/server';

const subject=z.object({kind:z.enum(['release','catalog','reported']),id:z.uuid()});
const write=z.discriminatedUnion('action',[
  subject.extend({action:z.literal('vote'),choice:z.enum(['cop','drop'])}).strict(),
  subject.extend({action:z.literal('fit'),choice:z.enum(['small','true','large']),note:z.string().trim().max(160).optional()}).strict(),
  subject.extend({action:z.literal('remove-note')}).strict(),
]);
const noStore={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Vary':'Cookie'};

function handle(run:(request:Request)=>Promise<unknown>){
  return async(request:Request)=>{
    try{
      if(!footwearCommunityEnabled())throw new RequestError('Not found',404);
      const localRead=request.method==='GET'&&!request.headers.has('origin')
        &&['same-origin',null].includes(request.headers.get('sec-fetch-site'));
      if(!localRead&&!validRequestOrigin(request))throw new RequestError('Invalid request origin',403);
      return Response.json(await run(request),{headers:noStore});
    }catch(error){
      const status=error instanceof RequestError?error.status:error instanceof SyntaxError||error instanceof z.ZodError?400:503;
      const message=error instanceof RequestError?error.message:status===400?'Invalid feedback.':'Community feedback is temporarily unavailable.';
      return Response.json({error:message},{status,headers:noStore});
    }
  };
}

export const GET=handle(async request=>{
  const q=new URL(request.url).searchParams;
  const {kind,id}=subject.parse({kind:q.get('kind'),id:q.get('id')});
  const {data,error}=await (await db()).rpc('footwear_community_read',{p_kind:kind,p_id:id,p_compact:q.get('compact')==='1'});
  if(error)throw new RequestError('Community feedback is temporarily unavailable.',503);
  if(data===null)throw new RequestError('Not found',404);
  return data;
});

export const POST=handle(async request=>{
  const client=await db();
  const {data:{user}}=await client.auth.getUser();
  if(!user)throw new RequestError('Log in to join in.',401);
  const value=write.parse(await communityJson(request,2048));
  const note=value.action==='fit'?value.note?.normalize('NFKC').trim()||null:null;
  if(note&&(note.length<3||note.length>160||!communityTextAllowed(note)||/[<>]/u.test(note)||Array.from(note).some(char=>char.charCodeAt(0)<32||char.charCodeAt(0)===127)))
    throw new RequestError('Use 3–160 characters without private contact details or links.',400);
  const {data,error}=await client.rpc('footwear_community_write',{
    p_kind:value.kind,p_id:value.id,p_action:value.action,p_choice:'choice' in value?value.choice:null,p_note:note,
  });
  if(error?.code==='42501')throw new RequestError('Community feedback is unavailable for this account or product.',403);
  if(error?.code==='P0001')throw new RequestError('Please wait before trying again.',429);
  if(error?.code==='22023')throw new RequestError('This feedback could not be accepted.',400);
  if(error||data!==true)throw new RequestError('Community feedback is temporarily unavailable.',503);
  return {ok:true};
});
