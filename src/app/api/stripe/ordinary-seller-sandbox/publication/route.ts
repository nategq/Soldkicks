import 'server-only';
import {z} from 'zod';
import {ordinarySandboxRequestActorSession} from '@/lib/ordinary-sandbox-actor-session';
import {viewer} from '@/lib/server';
import {listingDetails} from '@/lib/listing-input';
import {boxes,colors,sizeRanges} from '@/lib/market';
import {listingPhotoCount} from '@/lib/listing-photos';
import {ordinarySandboxEntryAvailable} from '@/lib/ordinary-seller-sandbox-onboarding.mjs';
import {hostedOrdinarySandboxPublicationGateway} from '@/lib/ordinary-seller-sandbox-hosted.mjs';

const root='/api/stripe/ordinary-seller-sandbox/publication';
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};
const json=(state:string,status:number,rest:Record<string,unknown>={})=>Response.json({state,...rest},{status,headers});
const box=z.enum(boxes);
const input=listingDetails.omit({listing_type:true,description:true}).extend({
  model_name:z.string().trim().min(1).max(100),
  footwear_sizing:z.enum(['mens','womens']),
  us_size:z.number().multipleOf(.5),
  main_color:z.enum(colors),
  condition:listingDetails.shape.condition.refine(value=>value!=='Not specified'),
  box_status:box,
  authenticity_attested:z.literal(true),
  photos:z.array(z.string().max(160)).min(listingPhotoCount.min).max(listingPhotoCount.max),
}).strict();
const versions={id:z.uuid(),revision:z.number().int().min(1).max(2147483646)};
const lifecycle=z.discriminatedUnion('operation',[
 z.object({operation:z.literal('edit'),...versions,item:input}).strict(),
 z.object({operation:z.literal('remove'),...versions}).strict(),
]);
export const runtime='nodejs';
export const dynamic='force-dynamic';

async function payload(request:Request){
 if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')??''))return null;
 const reader=request.body?.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
 if(!reader)return null;
 let text='',bytes=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   bytes+=value.byteLength;
   if(bytes>3400){void reader.cancel().catch(()=>{});return null;}
   text+=decoder.decode(value,{stream:true});
  }
  return JSON.parse(text+decoder.decode()) as unknown;
 }catch{return null;}finally{reader.releaseLock();}
}

async function handle(request:Request){
 const gate=hostedOrdinarySandboxPublicationGateway({request,verifiedSession:ordinarySandboxRequestActorSession()});
 if(!gate)return json('disabled',404);
 const u=new URL(request.url), origin=request.headers.get('origin');
 const post=request.method==='POST';
 if(u.origin!==gate.origin||u.pathname!==root||u.search||
    (post&&origin!==gate.origin)||(!post&&origin&&origin!==gate.origin)||
    (!post&&!['same-origin','none',null].includes(request.headers.get('sec-fetch-site'))))
  return json('unavailable',404);
 try{
  const user=await viewer();
  if(!user||!ordinarySandboxEntryAvailable({id:user.id,emailVerified:Boolean(user.email_confirmed_at),isAnonymous:user.is_anonymous!==false}))
   return json('unavailable',404);
  if(!post){
   const result=await gate.call(user.id,'list');
   if(!result||typeof result!=='object'||!['sandbox_published','not_started','verification_required','photo_unverified'].includes(result.state))
    return json('unavailable',404);
   return Response.json(result,{headers});
  }
  const body=await payload(request);
  const edit=body&&typeof body==='object'&&'operation' in body?lifecycle.safeParse(body):null;
  if(edit&&(!edit.success||!gate.lifecycle))return json('invalid_listing',400);
  const change=edit?.success?edit.data:null;
  const version=change?{p_id:change.id,p_revision:change.revision}:{};
  if(change?.operation==='remove'){
   const result=await gate.call(user.id,'remove',version);
   if(result?.state==='sandbox_removed')return json(result.state,200);
   if(result?.state==='fixture_conflict'||result?.state==='verification_required')return json(result.state,409);
   return json('unavailable',503);
  }
  const parsed=input.safeParse(change?.item??body);
  if(!parsed.success)return json('invalid_listing',400);
  const {photos,us_size,size_system}=parsed.data;
  const range=sizeRanges[size_system];
  if(us_size<range.min||us_size>range.max||new Set(photos).size!==photos.length||
     photos.some(value=>!value.startsWith(user.id+'/')||!/^[\w-]+\/[\w-]+\.(jpg|png|webp)$/.test(value)))
   return json('invalid_listing',400);
  const result=await gate.call(user.id,change?'edit':'publish',{...version,p_item:parsed.data});
  if(!result||typeof result!=='object')return json('unavailable',503);
  if(result.state==='sandbox_published')return Response.json(result,{status:change?200:201,headers});
  if(['verification_required','fixture_already_published','photo_unverified','fixture_conflict'].includes(result.state))return json(result.state,409);
  return json('invalid_listing',400);
 }catch{return json('unconfirmed',503);}
}

export const GET=handle;
export const POST=handle;

