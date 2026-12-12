import 'server-only';
import {ordinarySandboxRequestActorSession} from '@/lib/ordinary-sandbox-actor-session';
import {ordinarySandboxActorProofAvailable} from '@/lib/ordinary-sandbox-actor-proof.mjs';
import {ordinaryPublicKey} from '@/lib/ordinary-seller-sandbox-hosted.mjs';
import {ordinarySandboxWorkspaceHost} from '@/lib/ordinary-sandbox-auth-origin.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const maxBytes=1048576;
const storage='https://uorfkmptxsgwdkezacyc.supabase.co/storage/v1/object/';
const mount='/api/stripe/ordinary-seller-sandbox/photo';
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};
const json=(state:string,status:number,extra:Record<string,unknown>={})=>Response.json({state,...extra},{status,headers});
const extensions:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
function pictureMatches(bytes:Buffer,type:string){
 if(type==='image/jpeg')return bytes.length>=12&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 if(type==='image/png')return bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.toString('ascii',12,16)==='IHDR';
 return type==='image/webp'&&bytes.length>=16&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'&&
  ['VP8 ','VP8L','VP8X'].includes(bytes.toString('ascii',12,16));
}
async function picture(request:Request|Response){
 const reader=request.body?.getReader();
 if(!reader)return null;
 const pieces:Uint8Array[]=[];
 let size=0;
 try{
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   size+=value.length;if(size>maxBytes){void reader.cancel().catch(()=>null);return null;}
   pieces.push(value);
  }
  return Buffer.concat(pieces,size);
 }catch{return null;}finally{reader.releaseLock();}
}
export async function POST(request:Request){
 if(process.env.SOLDKICKS_ORDINARY_SANDBOX_PUBLICATION!=='enabled'||!ordinarySandboxActorProofAvailable())return json('disabled',404);
 const url=new URL(request.url), type=request.headers.get('content-type')??'', slot=url.searchParams.get('slot')??'';
 if(url.protocol!=='https:'||url.pathname!==mount||request.headers.get('origin')!==url.origin||
    !/^[1-8]$/.test(slot)||url.searchParams.size!==1||!Object.hasOwn(extensions,type))return json('unavailable',404);
 const key=ordinaryPublicKey();
 if(!key)return json('unavailable',404);
 let actor;
 try{actor=await ordinarySandboxRequestActorSession()();}catch{return json('unavailable',404);}
 if(!actor||actor.token===key||actor.token===process.env.SUPABASE_SERVICE_ROLE_KEY||
    ordinarySandboxWorkspaceHost({id:actor.actor,email_confirmed_at:'verified',is_anonymous:false})!==url.host)return json('unavailable',404);
 const bytes=await picture(request);
 if(!bytes||!pictureMatches(bytes,type))return json('invalid_photo',400);
 const path=actor.actor+'/photo-'+slot+'.'+extensions[type];
 try{
  const result=await fetch(storage+'ordinary-seller-fixtures/'+path,{
    method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(7000),body:new Uint8Array(bytes),
    headers:{apikey:key,authorization:'Bearer '+actor.token,'content-type':type,'x-upsert':'false'},
  });
  if(result.status===409)return json('slot_in_use',409);
  if(!result.ok)return json('photo_unavailable',503);
  return json('photo_uploaded',201,{path});
 }catch{return json('photo_unavailable',503);}
}

export async function GET(request:Request){
 if(process.env.SOLDKICKS_ORDINARY_SANDBOX_PUBLICATION!=='enabled'||!ordinarySandboxActorProofAvailable())return json('disabled',404);
 const url=new URL(request.url),file=url.searchParams.get('file')??'';
 if(url.protocol!=='https:'||url.pathname!==mount||url.searchParams.size!==1||!/^photo-[1-8][.](jpg|png|webp)$/.test(file)||
    !['same-origin','none',null].includes(request.headers.get('sec-fetch-site')))return json('unavailable',404);
 const key=ordinaryPublicKey();
 if(!key)return json('unavailable',404);
 try{
  const actor=await ordinarySandboxRequestActorSession()();
  if(!actor||actor.token===key||actor.token===process.env.SUPABASE_SERVICE_ROLE_KEY||
     ordinarySandboxWorkspaceHost({id:actor.actor,email_confirmed_at:'verified',is_anonymous:false})!==url.host)return json('unavailable',404);
  const result=await fetch(storage+'authenticated/ordinary-seller-fixtures/'+actor.actor+'/'+file,{
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),headers:{apikey:key,authorization:'Bearer '+actor.token},
  });
  const mime=Object.keys(extensions).find(type=>extensions[type]===file.split('.')[1]);
  if(!result.ok||!mime)return json('unavailable',404);
  const bytes=await picture(result);
  if(!bytes||!pictureMatches(bytes,mime))return json('unavailable',404);
  return new Response(new Uint8Array(bytes),{headers:{...headers,'Content-Type':mime,'X-Content-Type-Options':'nosniff'}});
 }catch{return json('unavailable',404);}
}
