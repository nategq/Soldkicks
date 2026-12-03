import {createClient} from '@supabase/supabase-js';
import {isDropwatchRssPhotoUrl} from '@/lib/dropwatch-rss-photos';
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
    const {data,error}=await client.from('releases').select('image_url').eq('id',id).eq('published',true)
      .abortSignal(AbortSignal.timeout(3000)).maybeSingle();
    const source=data?.image_url;
    if(error||typeof source!=='string'||!isDropwatchRssPhotoUrl(source))return notAvailable();
    const photo=await readDropPhoto(source);
    if(!photo)return notAvailable();
    return new Response(photo.data,{headers:{
      'Content-Type':photo.mime,'Content-Length':String(photo.data.byteLength),'X-Content-Type-Options':'nosniff',
      'Cache-Control':'public, max-age=120, s-maxage=900','Content-Security-Policy':"default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy':'same-site',
    }});
  }catch{return notAvailable();}
}
