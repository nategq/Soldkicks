import {z} from 'zod';
import {requireAdministrator} from '@/lib/administrator';
import {admin} from '@/lib/server';
import {isStockXImageUrl} from '@/lib/dropwatch-stockx-client';
import {isDropwatchRssPhotoUrl} from '@/lib/dropwatch-rss-photos';
import {readDropPhoto} from '@/lib/dropwatch-photo-response';

const notFound=()=>new Response(null,{status:404,headers:{'Cache-Control':'private, no-store'}});
export async function GET(request:Request){
  await requireAdministrator();
  const url=new URL(request.url);
  const id=z.uuid().safeParse(url.searchParams.get('id'));
  const kind=z.enum(['stockx','rss']).safeParse(url.searchParams.get('kind'));
  if(!id.success||!kind.success)return notFound();
  try{
    const {data,error}=await admin().rpc('dropwatch_dashboard_photo_queue')
      .eq('target_id',id.data).eq('kind',kind.data).abortSignal(AbortSignal.timeout(3000)).maybeSingle();
    const photoUrl=(data as {photo_url?:unknown}|null)?.photo_url;
    if(error||typeof photoUrl!=='string'||!(kind.data==='stockx'?isStockXImageUrl(photoUrl):isDropwatchRssPhotoUrl(photoUrl)))return notFound();
    const image=await readDropPhoto(photoUrl);
    if(!image)return notFound();
    return new Response(image.data,{headers:{'Content-Type':image.mime,'Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"}});
  }catch{return notFound();}
}
