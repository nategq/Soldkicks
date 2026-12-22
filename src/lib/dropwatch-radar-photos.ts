import 'server-only';
import {admin,db,configured} from '@/lib/server';
import {radarPhotoReference,type RadarIdentity,type RadarPhotoCandidate} from './dropwatch-radar-photo-policy';

const supportedSku=/^[A-Z0-9][A-Z0-9 -]{1,62}[A-Z0-9]$/;
type ReleasePhoto={brand:string;style_code_sku:string;image_path:string|null};
type CatalogPhoto={brand:string;style_code:string;reference_photo_path:string|null};

async function releasePhotos(skus:string[]):Promise<RadarPhotoCandidate[]>{
  const {data,error}=await (await db()).from('releases').select('brand,style_code_sku,image_path')
    .eq('published',true).in('style_code_sku',skus).not('image_path','is',null).limit(48).abortSignal(AbortSignal.timeout(2500));
  if(error)return [];
  return ((data??[]) as ReleasePhoto[]).map(row=>({brand:row.brand,sku:row.style_code_sku,path:row.image_path,source:'release',approved:true}));
}

async function catalogPhotos(skus:string[]):Promise<RadarPhotoCandidate[]>{
  if(!process.env.SUPABASE_SERVICE_ROLE_KEY)return [];
  // This query never reads raw scans, private community feedback or unpublished listings.
  const {data,error}=await admin().from('sneaker_catalog').select('brand,style_code,reference_photo_path')
    .eq('review_status','approved').like('reference_photo_path','catalog/dropwatch-approved-%')
    .or(skus.map(value=>'style_code.ilike.'+value).join(',')).limit(48).abortSignal(AbortSignal.timeout(2500));
  if(error)return [];
  return ((data??[]) as CatalogPhoto[]).map(row=>({brand:row.brand,sku:row.style_code,path:row.reference_photo_path,source:'catalog',approved:true}));
}

export async function listRadarPhotoUrls(identities:readonly RadarIdentity[]){
  const urls=new Map<string,string>();
  const skus=[...new Set(identities.map(row=>row.sku).filter(value=>supportedSku.test(value)))];
  if(!configured()||!skus.length)return urls;
  let origin:URL;
  try{
    origin=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL??'');
    if(origin.protocol!=='https:'||origin.username||origin.password)return urls;
  }catch{return urls;}
  // Work in small batches and fail closed on ambiguous/truncated results.
  for(let offset=0;offset<skus.length;offset+=24){
    const batch=skus.slice(offset,offset+24);
    const [releases,catalog]=await Promise.all([releasePhotos(batch).catch(()=>[]),catalogPhotos(batch).catch(()=>[])]);
    if(releases.length>=48||catalog.length>=48)continue;
    for(const row of identities.filter(row=>batch.includes(row.sku))){
      const photo=radarPhotoReference(row,[...releases,...catalog]);
      if(photo)urls.set(row.brand+'|'+row.sku,origin.origin+'/storage/v1/object/public/'+photo.bucket+'/'+photo.path);
    }
  }
  return urls;
}
