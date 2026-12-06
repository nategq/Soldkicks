import 'server-only';
import {createClient} from '@supabase/supabase-js';
import sharp from 'sharp';
import {RequestError} from '@/lib/server';
import {communityPreviewEnabled} from './community-environment';

export const photoInputLimit=960*1024;
export const photoOutputLimit=192*1024;
const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
export function communityPhotoWriter(){
  if(!communityPreviewEnabled()||process.env.VERCEL_GIT_COMMIT_REF!=='soldkicks-community-photos-preview'
    ||process.env.SOLDKICKS_COMMUNITY_PHOTOS_PREVIEW!=='enabled')return null;
  const key=process.env.SOLDKICKS_COMMUNITY_PHOTO_SANDBOX_KEY;
  if(!key)return null;
  try{
    const payload=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString('utf8'));
    if(payload.role!=='service_role'||payload.ref!=='uorfkmptxsgwdkezacyc')return null;
    return createClient(sandbox,key,{auth:{persistSession:false,autoRefreshToken:false}});
  }catch{return null;}
}
export async function normalizeCommunityPhoto(base64:string){
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)||base64.length%4!==0)
    throw new RequestError('Choose a JPEG, PNG or WebP photo.',400);
  const bytes=Buffer.from(base64,'base64');
  if(bytes.length>photoInputLimit)throw new RequestError('Choose a photo under 960 KB.',413);
  try{
    const img=sharp(bytes,{limitInputPixels:16_000_000,failOn:'warning'});
    const info=await img.metadata();
    if(!['jpeg','png','webp'].includes(info.format??'')||(info.pages??1)!==1)throw new Error('unsupported');
    const normalized=await img.rotate().resize(1000,1000,{fit:'inside',withoutEnlargement:true}).flatten({background:'white'})
      .webp({quality:74}).toBuffer(); // Sharp strips EXIF/GPS by default.
    if(normalized.length>photoOutputLimit)throw new RequestError('Choose a smaller photo.',413);
    return normalized.toString('base64');
  }catch(error){
    if(error instanceof RequestError)throw error;
    throw new RequestError('Choose a valid JPEG, PNG or WebP photo.',400);
  }
}
