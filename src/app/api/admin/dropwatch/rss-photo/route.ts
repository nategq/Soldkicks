import {NextResponse} from 'next/server';
import {z} from 'zod';
import {requireAdministrator} from '@/lib/administrator';
import {admin,validRequestOrigin} from '@/lib/server';
import {isDropwatchRssPhotoUrl} from '@/lib/dropwatch-rss-photos';

export async function POST(request:Request){
  if(!validRequestOrigin(request))return new Response('Forbidden',{status:403});
  await requireAdministrator();
  const size=Number(request.headers.get('content-length'));
  if(!Number.isSafeInteger(size)||size<=0||size>16000)return new Response('Invalid request',{status:400});
  const target=new URL('/admin/dropwatch',request.url);
  const done=(status:string)=>{
    target.searchParams.set('rss_photo',status);
    target.hash='rss-photo-review';
    return NextResponse.redirect(target,303);
  };
  try{
    const form=await request.formData();
    const id=z.uuid().parse(form.get('release_id'));
    target.searchParams.set('edit',id);
    const client=admin();
    if(form.get('action')==='remove'){
      const {error}=await client.from('releases').update({image_url:null}).eq('id',id);
      return done(error?'error':'removed');
    }
    const image=z.string().max(2048).parse(form.get('image_url'));
    const article=z.string().max(2048).parse(form.get('article_url'));
    if(form.get('action')!=='approve'||form.get('permission')!=='on'||!isDropwatchRssPhotoUrl(image))return done('invalid');
    const {data,error}=await client.rpc('dropwatch_review_rss_photo',{target_id:id,expected_image:image,expected_article:article});
    return done(error?'error':data===true?'approved':'stale');
  }catch{return done('error');}
}
