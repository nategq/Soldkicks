import {NextResponse} from 'next/server';
import {admin,validRequestOrigin} from '@/lib/server';
import {validEmailLink} from '@/lib/dropwatch-email';

export async function POST(request:Request){
  if(!validRequestOrigin(request))return new Response(null,{status:403});
  const length=Number(request.headers.get('content-length'));
  if(!Number.isSafeInteger(length)||length<=0||length>3000)return new Response(null,{status:400});
  const url=new URL('/releases/email',request.url);
  const done=(status:string)=>{url.searchParams.set('result',status);return NextResponse.redirect(url,303);};
  try{
    const form=await request.formData();
    const mode=String(form.get('mode')??''),id=String(form.get('id')??''),token=String(form.get('token')??'');
    if(!validEmailLink(mode,id,token))return done('invalid');
    const table=admin().from('dropwatch_email_subscriptions');
    const stamp=new Date().toISOString();
    const change=mode==='confirm'?table.update({confirmed_at:stamp}).eq('id',id).is('removed_at',null).is('confirmed_at',null)
      :table.update({removed_at:stamp,email:id+'@deleted.invalid',zip:null}).eq('id',id).is('removed_at',null);
    const {error}=await change.abortSignal(AbortSignal.timeout(4000));
    if(error)return done('error');
    return done(mode==='confirm'?'confirmed':'unsubscribed');
  }catch{return done('error');}
}
