import {createClient} from '@supabase/supabase-js';
import {isDropwatchRssPhotoUrl} from '@/lib/dropwatch-rss-photos';
import {isStockXImageUrl} from '@/lib/dropwatch-stockx-client';
import {isRapidApiImageUrl} from '@/lib/dropwatch-rapidapi-client';
import {rapidApiPhotosLicensed,licensedRssPublishers,stockXPhotosLicensed} from '@/lib/dropwatch-photo-rights';
import {readDropPhoto} from '@/lib/dropwatch-photo-response';

export const runtime='nodejs';
const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const notAvailable=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});

export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  if(!uuid.test(id))return notAvailable();
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(!url||!key)return notAvailable();
  try{
    const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    const getFields=(fields:string)=>client.from('releases').select(fields).eq('id',id).eq('published',true)
      .abortSignal(AbortSignal.timeout(3000)).maybeSingle();
    const primary=await getFields('image_url,sneakerdb_image_url,rss_auto_image_url,rss_auto_publisher,stockx_image_url');
    const result=primary.error?.code==='42703'||primary.error?.code==='PGRST204'?await getFields('image_url'):primary;
    if(result.error||!result.data)return notAvailable();
    const row=result.data as unknown as {image_url?:string;stockx_image_url?:string;sneakerdb_image_url?:string;rss_auto_image_url?:string;rss_auto_publisher?:string};
    const sources=[
      row.stockx_image_url&&stockXPhotosLicensed()&&isStockXImageUrl(row.stockx_image_url)?row.stockx_image_url:null,
      row.sneakerdb_image_url&&rapidApiPhotosLicensed()&&isRapidApiImageUrl(row.sneakerdb_image_url)?row.sneakerdb_image_url:null,
      row.image_url&&isDropwatchRssPhotoUrl(row.image_url)?row.image_url:null,
      row.rss_auto_image_url&&row.rss_auto_publisher&&licensedRssPublishers().includes(row.rss_auto_publisher)
        &&isDropwatchRssPhotoUrl(row.rss_auto_image_url)?row.rss_auto_image_url:null,
    ];
    let photo:null|Awaited<ReturnType<typeof readDropPhoto>>=null;
    for(const source of new Set(sources)){
      if(!source)continue;
      photo=await readDropPhoto(source).catch(()=>null);
      if(photo)break;
    }
    if(!photo)return notAvailable();
    return new Response(photo.data,{headers:{
      'Content-Type':photo.mime,'Content-Length':String(photo.data.byteLength),'X-Content-Type-Options':'nosniff',
      'Cache-Control':'public, max-age=120, s-maxage=900','Content-Security-Policy':"default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy':'same-site',
    }});
  }catch{return notAvailable();}
}
