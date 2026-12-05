import {selectVisualCatalogMatch,visualSearchFloor} from '@/lib/smartscan-visual-policy';
import {guestVisionEnabled} from '@/lib/smartscan-vision-policy';
import {scanCatalogFields,showScanEntry,type Entry} from '@/lib/public-smartscan-entry';
import {z} from 'zod';
import {endpoint} from '@/lib/server';
import {issueScanToken,normalizeScanVector,scanMatchQuery} from '@/lib/public-smartscan';
import {publicScanRequest} from '@/lib/public-smartscan-request';
import {scanStyleAliases,styleCodePattern} from '@/lib/smartscan';
import {findDropWatchRelease} from '@/lib/dropwatch-matches';

const input=z.object({
  code:z.string().trim().min(1).max(256).optional(),
  query:z.string().trim().min(2).max(64).optional(),
  embedding:z.array(z.number().finite()).length(512).optional(),
}).strict();
export const POST=endpoint(async request=>{
  const {client,key,secret,payload}=await publicScanRequest(request,'lookup',16000);
  const {query,code,embedding}=input.parse(payload);
  const catalog=()=>client.from('sneaker_catalog').select(scanCatalogFields).eq('review_status','approved');
  const show=(row:Entry)=>showScanEntry(client,row);
  if(query){
    const term=scanMatchQuery(query.replace(/^(\d{6})_(\d{2})$/,'$1-$2'));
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
    return {matches:[],confidence:null,visualAvailable:!error&&Boolean(data?.length),visionAvailable:guestVisionEnabled(request),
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
      const found=await Promise.all(scanStyleAliases(code).map(value=>
        catalog().ilike('style_code',value.replaceAll('_','\\_')).limit(2)));
      for(const result of found)if(result.error)throw result.error;
      const rows=found.flatMap(result=>result.data??[]);
      if(rows.length===1)matched=rows[0];
    }
  }
  const exact=Boolean(matched);
  const vector=embedding?normalizeScanVector(embedding):null;
  if(!matched&&vector){
    const {data,error}=await client.rpc('smartscan_visual_matches',{query_embedding:JSON.stringify(vector),min_similarity:visualSearchFloor});
    if(error)throw error;
    const preview=process.env.VERCEL_ENV==='preview'
      && process.env.NEXT_PUBLIC_SUPABASE_URL==='https://uorfkmptxsgwdkezacyc.supabase.co';
    const candidate=selectVisualCatalogMatch(data??[],preview);
    if(candidate){
      const found=await catalog().eq('id',candidate).maybeSingle();
      if(found.error)throw found.error;
      matched=found.data;
    }
  }
  const releaseId=matched?await findDropWatchRelease(client,matched.brand,matched.style_code).catch(()=>undefined):undefined;
  return {matches:matched?[{...show(matched),...(releaseId?{releaseId}:{})}]:[],confidence:matched?(exact?'exact':'possible'):null,verificationToken:issueScanToken(secret,key,matched?.id??null,exact)};
},true);
