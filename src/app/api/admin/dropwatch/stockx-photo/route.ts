import {NextResponse} from 'next/server';
import {z} from 'zod';
import {requireAdministrator} from '@/lib/administrator';
import {admin,validRequestOrigin} from '@/lib/server';
import {isStockXImageUrl} from '@/lib/dropwatch-stockx-client';

export async function POST(request:Request){
  if(!validRequestOrigin(request))return new Response('Forbidden',{status:403});
  await requireAdministrator();
  const size=Number(request.headers.get('content-length'));
  if(!Number.isSafeInteger(size)||size<=0||size>16000)return new Response('Invalid request',{status:400});
  const target=new URL('/admin/dropwatch',request.url);
  const done=(status:string)=>{
    target.searchParams.set('stockx_photo',status);
    target.hash='stockx-photo-review';
    return NextResponse.redirect(target,303);
  };
  try{
    const form=await request.formData();
    const id=z.uuid().parse(form.get('release_id'));
    target.searchParams.set('edit',id);
    const client=admin();
    if(form.get('action')==='remove'){
      const {data,error}=await client.rpc('dropwatch_remove_stockx_photo',{target_id:id});
      return done(error?'error':data===true?'removed':'stale');
    }
    const tested=z.string().max(2048).safeParse(form.get('image_url'));
    if(form.get('action')!=='approve'||form.get('permission')!=='on'||!tested.success||!isStockXImageUrl(tested.data))return done('invalid');
    const {data,error}=await client.rpc('dropwatch_approve_stockx_photo',{target_id:id,expected_image:tested.data});
    return done(error?'error':data===true?'approved':'stale');
  }catch{return done('error');}
}
