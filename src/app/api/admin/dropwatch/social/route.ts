import {randomUUID} from 'node:crypto';
import {after,NextResponse} from 'next/server';
import {requireAdministrator} from '@/lib/administrator';
import {admin,validRequestOrigin} from '@/lib/server';
import {dispatchDropwatchSocial,parseSocialWebhook} from '@/lib/dropwatch-social';

export const runtime='nodejs';

export async function POST(request:Request){
  if(!validRequestOrigin(request))return new Response('Forbidden',{status:403});
  await requireAdministrator();
  const destination=new URL('/admin/dropwatch',request.url);
  destination.hash='dropwatch-social';
  function result(code:string){
    destination.searchParams.set('social_status',code);
    return NextResponse.redirect(destination,303);
  }
  if(process.env.VERCEL_ENV!=='production')return result('error');
  const length=Number(request.headers.get('content-length')??0);
  if(!Number.isSafeInteger(length)||length<1||length>8192)return result('error');
  try{
    const form=await request.formData();
    const action=form.get('action');
    const client=admin();
    if(action==='save'||action==='disable'){
      const raw=action==='save'?String(form.get('webhook_url')??'').trim():'';
      const url=raw?parseSocialWebhook(raw):null;
      if(raw&&!url)return result('invalid_url');
      const {error}=await client.from('dropwatch_social_settings').upsert({
        id:true,webhook_url:url?.href??null,webhook_host:url?.hostname??null,enabled:Boolean(url),
        destination_version:randomUUID(),updated_at:new Date().toISOString(),
      },{onConflict:'id'});
      return result(error?'error':url?'saved':'disabled');
    }
    if(action==='send'){
      const releaseId=String(form.get('release_id')??'');
      if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(releaseId))return result('invalid_release');
      const {data,error}=await client.rpc('dropwatch_social_manual',{p_release:releaseId});
      if(error)return result('error');
      if(data==='queued')after(dispatchDropwatchSocial);
      return result(data==='queued'||data==='unconfigured'||data==='invalid_release'?data:'error');
    }
    return result('error');
  }catch{return result('error');}
}
