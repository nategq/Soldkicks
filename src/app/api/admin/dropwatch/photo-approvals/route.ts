import {NextResponse} from 'next/server';
import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {requireAdministrator} from '@/lib/administrator';
import {admin,validRequestOrigin} from '@/lib/server';
import {isStockXImageUrl} from '@/lib/dropwatch-stockx-client';
import {isDropwatchRssPhotoUrl} from '@/lib/dropwatch-rss-photos';
import {stockXPhotosLicensed} from '@/lib/dropwatch-photo-rights';

const item=z.object({target_id:z.uuid(),kind:z.enum(['stockx','rss']),photo_url:z.string().max(2048)});
const list=z.array(item).min(1).max(5);
export async function POST(request:Request){
  if(!validRequestOrigin(request))return new Response('Forbidden',{status:403});
  await requireAdministrator();
  const url=new URL('/admin',request.url);
  url.searchParams.set('tab','approvals');
  url.hash='dropwatch-photo-approvals';
  const done=(status:string,count?:number)=>{
    url.searchParams.set('photo_approvals',status);
    if(count)url.searchParams.set('photo_count',String(count));
    return NextResponse.redirect(url,303);
  };
  const length=Number(request.headers.get('content-length'));
  if(!Number.isSafeInteger(length)||length<=0||length>50000)return done('invalid');
  try{
    const form=await request.formData();
    if(form.get('permission')!=='on')return done('invalid');
    const bulk=form.get('bulk');
    const single=form.get('single');
    if((bulk===null)===(single===null))return done('invalid');
    const selection=list.parse(typeof bulk==='string'?JSON.parse(bulk):[JSON.parse(String(single))]);
    if(new Set(selection.map(row=>row.target_id)).size!==selection.length)return done('invalid');
    if(selection.some(row=>row.kind==='stockx'
      ?!(stockXPhotosLicensed()&&isStockXImageUrl(row.photo_url))
      :!isDropwatchRssPhotoUrl(row.photo_url)))return done('invalid');
    const {data,error}=await admin().rpc('dropwatch_publish_review_tier_photos',{selection})
      .abortSignal(AbortSignal.timeout(6000));
    if(error)return done('error');
    if(typeof data!=='number'||data<1)return done('stale');
    revalidatePath('/');
    revalidatePath('/releases');
    revalidatePath('/releases/[id]','page');
    revalidatePath('/admin');
    return done('published',data);
  }catch{return done('error');}
}
