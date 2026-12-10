import {NextResponse} from 'next/server';
import {revalidatePath} from 'next/cache';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {z} from 'zod';
import {admin,validRequestOrigin,viewer} from '@/lib/server';
import {hasSoldKicksAdminAccess} from '@/lib/soldkicks-admin-access.mjs';
import {smartScanApprovedReferencesEnabled} from '@/lib/smartscan-reference-scope';
import {normalizeScanVector} from '@/lib/public-smartscan';
import {scanStyleAliases} from '@/lib/smartscan';

export const runtime='nodejs';
const fields=z.object({
  brand:z.string().trim().min(1).max(64),model:z.string().trim().min(1).max(100),
  style:z.string().trim().toUpperCase().regex(/^(?=[A-Z0-9_-]*[0-9])[A-Z0-9]{2,24}(?:[-_][A-Z0-9]{1,16}){0,2}$/).max(64),
  approved_reference:z.literal('on'),
});
const identity=(text:string)=>text.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const failure=(error:string,status:number)=>NextResponse.json({error},{status});
const conflict=()=>failure('This SKU is already in the catalog. Its identity or reference is unchanged; review it in Admin → Catalog.',409);

export async function POST(request:Request){
  if(!smartScanApprovedReferencesEnabled()||!validRequestOrigin(request)||
    !hasSoldKicksAdminAccess(await viewer()))
    return failure('Only the SoldKicks catalog administrator can publish a scan reference.',403);
  if(Number(request.headers.get('content-length')??0)>900_000)
    return failure('The captured photo is too large.',413);
  const form=await request.formData().catch(()=>null);
  if(!form)return failure('Could not read the scan submission.',400);
  const parsed=fields.safeParse(Object.fromEntries(['brand','model','style','approved_reference'].map(key=>[key,form.get(key)])));
  const photo=form.get('photo'),raw=form.get('vector');
  if(!parsed.success||!(photo instanceof File)||photo.type!=='image/jpeg'||photo.size<8||photo.size>750_000||
    typeof raw!=='string'||raw.length>16_000)return failure('Enter brand, model and exact SKU, and approve use of this shoe photo.',400);
  let vector:number[]|null=null;
  try{vector=normalizeScanVector(z.array(z.number().finite()).length(512).parse(JSON.parse(raw)));}catch{/* invalid */}
  if(!vector)return failure('The on-device visual reference is invalid. Rescan the shoe.',400);
  const {brand,model,style}=parsed.data;
  const client=admin();
  const read=await Promise.all(scanStyleAliases(style).map(code=>client.from('sneaker_catalog')
    .select('id,brand,model,style_code,review_status,reference_photo_path,embedding_model,has_embedding:image_embedding')
    .ilike('style_code',code.replaceAll('_','\\_')).limit(2)));
  if(read.some(row=>row.error))return failure('Could not check the catalog. Nothing was updated.',503);
  const entries=read.flatMap(row=>row.data??[]);
  const prior=entries[0];
  if(entries.length>1||prior&&(prior.review_status!=='approved'||prior.reference_photo_path||prior.embedding_model||
    prior.has_embedding||identity(prior.brand)!==identity(brand)||identity(prior.model)!==identity(model)))return conflict();

  let bytes:Buffer;
  try{
    const image=sharp(Buffer.from(await photo.arrayBuffer()),{limitInputPixels:1_100_000,failOn:'error'});
    if((await image.metadata()).format!=='jpeg')return failure('A live camera photo is required.',400);
    // Decode and re-encode; no EXIF or other uploaded metadata is published.
    bytes=await image.rotate().resize(1024,1024,{fit:'inside',withoutEnlargement:true}).jpeg({quality:84}).toBuffer();
  }catch{return failure('Could not read this camera photo. Rescan the shoe.',400);}
  const path='catalog/scan-'+randomUUID()+'.jpg';
  const bucket=client.storage.from('sneaker-photos');
  const put=await bucket.upload(path,bytes,{contentType:'image/jpeg',upsert:false});
  if(put.error)return failure('Could not save the catalog photo.',503);
  const reference={reference_photo_path:path,image_embedding:JSON.stringify(vector),embedding_model:'openai/clip-vit-base-patch32'};
  const saved=prior?await client.from('sneaker_catalog').update(reference)
    .eq('id',prior.id).eq('review_status','approved').eq('style_code',prior.style_code).eq('brand',prior.brand).eq('model',prior.model)
    .is('reference_photo_path',null).is('image_embedding',null).is('embedding_model',null).select('id').maybeSingle()
    :await client.from('sneaker_catalog').insert({brand,model,style_code:style,review_status:'approved',...reference}).select('id').single();
  if(saved.error?.code==='23505'||(!saved.error&&!saved.data)){
    await bucket.remove([path]); // This request's own unused object, never a shared or existing reference.
    return conflict();
  }
  if(saved.error)return failure('Could not confirm the catalog save. Check the exact SKU in Admin before retrying.',503);
  revalidatePath('/admin/catalog');
  return NextResponse.json({style:prior?.style_code??style},{status:201});
}
