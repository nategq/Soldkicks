import {NextResponse} from 'next/server';
import {revalidatePath} from 'next/cache';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';
import {admin,validRequestOrigin,viewer} from '@/lib/server';
import {hasSoldKicksAdminAccess} from '@/lib/soldkicks-admin-access.mjs';
import {smartScanApprovedReferencesEnabled} from '@/lib/smartscan-reference-scope';
import {scanClientKey} from '@/lib/public-smartscan';
import {parseCrowdIdentity,validateCrowdPhoto} from '@/lib/smartscan-crowd-sanity';
import {z} from 'zod';

export const runtime='nodejs';
export const maxDuration=45;
const failure=(error:string,status:number)=>NextResponse.json({error},{status});
const guestCookie='__Host-sk-catalog-session';
const digest=(secret:string,value:string)=>createHmac('sha256',secret).update(value).digest('hex');

function readGuest(request:Request,secret:string){
  const stored=request.headers.get('cookie')?.split(';').map(value=>value.trim())
    .find(value=>value.startsWith(guestCookie+'='))?.slice(guestCookie.length+1);
  if(!stored||!/^[0-9a-f]{32}\.[0-9a-f]{64}$/.test(stored))return;
  const [id,signature]=stored.split('.');
  if(timingSafeEqual(Buffer.from(digest(secret,'crowd-cookie:'+id),'hex'),Buffer.from(signature,'hex')))return id;
}

export async function POST(request:Request){
  if(!smartScanApprovedReferencesEnabled()||!validRequestOrigin(request))
    return failure('Open SmartScan from SoldKicks to submit a catalog review.',403);
  const secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!secret)return failure('The catalog review service is not available.',503);
  if(Number(request.headers.get('content-length')??0)>900_000)
    return failure('The captured photo is too large. Take a fresh scan.',413);
  const contentType=request.headers.get('content-type');
  if(!contentType?.startsWith('multipart/form-data;'))return failure('Submit the captured shoe photo from SmartScan.',400);
  const form=await request.formData().catch(()=>null);
  if(!form)return failure('Could not read the scan submission.',400);
  const action=form.get('action');
  if(action!=='vote'&&action!=='admin-lock')return failure('Choose a catalog review action.',400);
  const user=await viewer();
  const owner=Boolean(user&&hasSoldKicksAdminAccess(user));
  if(action==='admin-lock'&&!owner)return failure('Only the SoldKicks catalog administrator can lock an entry.',403);
  const client=admin();
  const ip=process.env.VERCEL==='1'?request.headers.get('x-vercel-forwarded-for')?.trim():null;
  const admission=await client.rpc('public_smartscan_admit',{p_client:scanClientKey(secret,ip&&isIP(ip)?ip:'shared'),p_kind:'feedback'});
  if(admission.error)return failure('The catalog review service is not available.',503);
  if(admission.data!==true)return failure('Too many submissions. Try again in a minute.',429);
  let result;
  let guest:string|undefined;
  let guestNew=false;
  const selected=form.get('submission_id');
  if(action==='admin-lock'&&selected){
    if(!z.uuid().safeParse(selected).success)return failure('Choose an existing pending submission.',400);
    result=await client.rpc('smartscan_crowd_admin_lock',{
      p_admin:user!.id,p_submission:selected,p_brand:null,p_model:null,p_colorway:null,p_sku:null,p_embedding:null,
    });
  }else{
    const identity=parseCrowdIdentity({brand:form.get('brand'),model:form.get('model'),colorway:form.get('colorway'),sku:form.get('sku')});
    if(!identity.ok)return failure(identity.error,400);
    const photo=form.get('photo'),raw=form.get('vector');
    if(!(photo instanceof File)||photo.type!=='image/jpeg'||photo.size<8||photo.size>750_000||
      typeof raw!=='string'||raw.length>16_000)return failure('Scan one shoe, then submit the captured frame.',400);
    if(action==='admin-lock'&&form.get('identity_verified')!=='on')
      return failure('Confirm you verified the exact shoe before locking.',400);
    let input:unknown;
    try{input=JSON.parse(raw);}catch{return failure('The camera reference is unreadable. Rescan the shoe.',400);}
    const validated=await validateCrowdPhoto(photo,input);
    if(!validated.ok)return failure(validated.error,422);
    const {brand,model,colorway,sku}=identity.identity;
    const fields={p_brand:brand,p_model:model,p_colorway:colorway,p_sku:sku||null,p_embedding:JSON.stringify(validated.vector)};
    if(action==='admin-lock'){
      result=await client.rpc('smartscan_crowd_admin_lock',{...fields,p_admin:user!.id,p_submission:null});
    }else{
      const voter=user?.email_confirmed_at&&user.is_anonymous===false?user.id:null;
      if(!voter){
        guest=readGuest(request,secret);
        if(!guest){guest=randomBytes(16).toString('hex');guestNew=true;}
      }
      result=await client.rpc('smartscan_crowd_vote',{...fields,p_voter:voter,p_session:guest?digest(secret,'crowd-session:'+guest):null});
    }
  }
  if(result.error)return failure('Could not save the catalog review. Try again shortly.',503);
  const value=result.data as {state?:string;approvals?:number}|null;
  if(!value?.state||value.state==='invalid')return failure('The submitted identity or visual evidence did not pass the catalog checks.',422);
  if(value.state==='full')return failure('The catalog review limit was reached. Try again later.',429);
  if(value.state==='conflict')return failure('That SKU conflicts with another identity. No verified catalog entry was changed.',409);
  if(action==='admin-lock'&&value.state!=='locked')return failure('The candidate is no longer available for approval.',409);
  if(value.state==='locked'||value.state==='promoted')revalidatePath('/admin/catalog');
  const response=NextResponse.json({...value,guest:Boolean(guest)});
  if(guest&&guestNew)response.cookies.set(guestCookie,guest+'.'+digest(secret,'crowd-cookie:'+guest),{
    path:'/',secure:true,httpOnly:true,sameSite:'lax',maxAge:30*24*60*60,
  });
  return response;
}

// Protected Preview smoke check. Fixed, already-public product fixtures only;
// no caller-provided URL, no auth capture, no rows inserted and no credit usage.
export async function GET(){
  if(process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!=='soldkicks-smartscan-crowd')
    return new Response(null,{status:404});
  const {default:sharp}=await import('sharp');
  const files=[
    ['shoe','https://aloahvgxogdhyflipppr.supabase.co/storage/v1/object/public/sneaker-photos/catalog/sk-20261205-e167c596b3d2-ref-DD1391-101.jpg'],
    ['nonShoe','https://soldkicks.com/sold-kicks-mark.webp'],
  ] as const;
  try{
    const results=await Promise.all(files.map(async ([name,url])=>{
      const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw new Error('Catalog fixture unavailable');
      const source=Buffer.from(await response.arrayBuffer());
      const bytes=await sharp(source,{limitInputPixels:5_000_000}).resize(800,800,{fit:'inside',withoutEnlargement:true}).jpeg().toBuffer();
      const fixture=new File([new Uint8Array(bytes)],name+'.jpg',{type:'image/jpeg'});
      const vector=Array.from({length:512},(_,i)=>i%2?.063:0);
      const verdict=await validateCrowdPhoto(fixture,vector);
      return {fixture:name,accepted:verdict.ok,...(!verdict.ok?{warning:verdict.error}:{})};
    }));
    const passed=results[0].accepted&&!results[1].accepted;
    return NextResponse.json({passed,checks:results},{status:passed?200:503,headers:{'cache-control':'no-store'}});
  }catch{return failure('Protected detector check is unavailable.',503);}
}
