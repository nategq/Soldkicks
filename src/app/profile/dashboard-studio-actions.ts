'use server';

import sharp from 'sharp';
import {z} from 'zod';
import {db,viewer} from '@/lib/server';
import {sellerDashboardAccess} from '@/lib/seller-dashboard-access';
import {dashboardThemes,normalizeDashboardPreferences} from '@/lib/dashboard-studio';

const ids=z.array(z.string().max(32)).max(20);
const request=z.object({kind:z.enum(['buyer','seller']),theme:z.enum(dashboardThemes.map(theme=>theme.id)),
  order:ids,pinned:ids,hidden:ids,removeImage:z.boolean()}).strict();
const bad={ok:false as const,message:'Dashboard settings could not be saved.'};

export async function saveDashboardStudio(form:FormData){
  const user=await viewer();
  if(!user)return bad;
  const raw=form.get('settings');
  if(typeof raw!=='string'||raw.length>3000)return bad;
  let input:unknown;
  try{input=JSON.parse(raw);}catch{return bad;}
  const parsed=request.safeParse(input);
  if(!parsed.success)return bad;
  const {kind,removeImage}=parsed.data;
  const client=await db();
  if(kind==='seller'&&await sellerDashboardAccess(client,user.id).catch(()=> 'buyer')==='buyer')return bad;
  const prefs=normalizeDashboardPreferences(parsed.data,kind);
  const file=form.get('image');
  const patch:{background_webp?:string|null}={};
  if(removeImage)patch.background_webp=null;
  if(file instanceof File&&file.size>0){
    if(file.size>512*1024||!['image/jpeg','image/png','image/webp'].includes(file.type)){
      return {ok:false as const,message:'Choose a JPEG, PNG or WebP image no bigger than 512 KB.'};
    }
    try{
      const source=sharp(Buffer.from(await file.arrayBuffer()),{limitInputPixels:16_000_000,failOn:'error'});
      const info=await source.metadata();
      if(!info.format||!['jpeg','png','webp'].includes(info.format)||(info.pages??1)>1)
        return {ok:false as const,message:'Choose a still JPEG, PNG or WebP image.'};
      const image=await source.rotate().resize(1200,900,{fit:'inside',withoutEnlargement:true})
        .webp({quality:72}).toBuffer();
      if(image.length>192*1024)return {ok:false as const,message:'Choose a simpler image or reduce its dimensions.'};
      patch.background_webp=image.toString('base64');
    }catch{return {ok:false as const,message:'This image could not be opened. Pick another image.'};}
  }
  const {error}=await client.from('dashboard_studio_preferences').upsert({
    user_id:user.id,kind,theme:prefs.theme,module_order:prefs.order,pinned:prefs.pinned,hidden:prefs.hidden,...patch,
  },{onConflict:'user_id,kind'});
  if(error)return bad;
  return {ok:true as const,preferences:prefs,imageChanged:Object.hasOwn(patch,'background_webp'),image:patch.background_webp??null};
}
