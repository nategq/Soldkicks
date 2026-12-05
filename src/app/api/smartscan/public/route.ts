import {z} from 'zod';
import {endpoint} from '@/lib/server';
import {issueScanToken,normalizeScanVector,safeReferencePath,scanMatchQuery} from '@/lib/public-smartscan';
import {publicScanRequest} from '@/lib/public-smartscan-request';
import {styleCodePattern} from '@/lib/smartscan';
import {findDropWatchRelease} from '@/lib/dropwatch-matches';

const input=z.object({
  code:z.string().trim().min(1).max(256).optional(),
  query:z.string().trim().min(2).max(64).optional(),
  embedding:z.array(z.number().finite()).length(512).optional(),
}).strict();
const fields='id,brand,model,colorway,style_code,retail_price_cents,description,reference_photo_path';
type Entry={id:string;brand:string;model:string;colorway:string|null;style_code:string;retail_price_cents:number|null;description:string|null;reference_photo_path:string|null};

export const POST=endpoint(async request=>{
  const {client,key,secret,payload}=await publicScanRequest(request,'lookup',16000);
  const {query,code,embedding}=input.parse(payload);
  const catalog=()=>client.from('sneaker_catalog').select(fields).eq('review_status','approved');
  const show=(row:Entry)=>({id:row.id,brand:row.brand,model:row.model,colorway:row.colorway,styleCode:row.style_code,
    retailPrice:row.retail_price_cents===null?null:row.retail_price_cents/100,description:row.description?.slice(0,360)??null,
    source:'catalog' as const,...(safeReferencePath(row.reference_photo_path)?
      {referencePhotoUrl:client.storage.from('sneaker-photos').getPublicUrl(row.reference_photo_path).data.publicUrl}:{})});
  if(query){
    const term=scanMatchQuery(query);
    if(term.length<2)return {matches:[]};
    const {data,error}=await catalog().or('style_code.ilike.%'+term+'%,model.ilike.%'+term+'%,brand.ilike.%'+term+'%')
      .order('model').order('id').limit(6);
    if(error)throw error;
    const rows=data??[];
    const {data:ranking}=rows.length?await client.rpc('public_smartscan_exact_rank',{p_ids:rows.map(row=>row.id)}):{data:null};
    const rank=new Map<string,number>((ranking??[]).map((item:{catalog_id:string;confirmations:number})=>[item.catalog_id,item.confirmations]));
    const exactStyle=(row:Entry)=>Number(row.style_code.toUpperCase()===term.toUpperCase());
    rows.sort((a,b)=>exactStyle(b)-exactStyle(a)||(rank.get(b.id)??0)-(rank.get(a.id)??0));
    return {matches:rows.map(row=>({...show(row),verificationToken:issueScanToken(secret,key,row.id,false)})),
      verificationToken:issueScanToken(secret,key,null,false)};
  }
  if(!code&&!embedding){
    const {data,error}=await catalog().not('image_embedding','is',null).limit(1);
    return {matches:[],confidence:null,visualAvailable:!error&&Boolean(data?.length),
      verificationToken:issueScanToken(secret,key,null,false)};
  }
  let matched:Entry|null=null;
  if(code){
    const {data,error}=await client.from('sneaker_catalog_barcode').select('catalog_id').eq('barcode',code).maybeSingle();
    if(error)throw error;
    if(data){
      const found=await catalog().eq('id',data.catalog_id).maybeSingle();
      if(found.error)throw found.error;
      matched=found.data;
    }
    if(!matched&&styleCodePattern.test(code)){
      const found=await catalog().ilike('style_code',code.replaceAll('_','\\_')).limit(2);
      if(found.error)throw found.error;
      if(found.data.length===1)matched=found.data[0];
    }
  }
  const exact=Boolean(matched);
  const vector=embedding?normalizeScanVector(embedding):null;
  if(!matched&&vector){
    const {data,error}=await client.rpc('smartscan_visual_matches',{query_embedding:JSON.stringify(vector),min_similarity:0.90});
    if(error)throw error;
    if(data?.length&&(data.length===1||data[0].similarity-data[1].similarity>=0.04)){
      const found=await catalog().eq('id',data[0].catalog_id).maybeSingle();
      if(found.error)throw found.error;
      matched=found.data;
    }
  }
  const releaseId=matched?await findDropWatchRelease(client,matched.brand,matched.style_code).catch(()=>undefined):undefined;
  return {matches:matched?[{...show(matched),...(releaseId?{releaseId}:{})}]:[],confidence:matched?(exact?'exact':'possible'):null,verificationToken:issueScanToken(secret,key,matched?.id??null,exact)};
},true);
