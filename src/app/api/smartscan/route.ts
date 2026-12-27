import {details,recognize} from '@/lib/smartscan-gemini';
import {z} from 'zod';
import {findDropWatchRelease} from '@/lib/dropwatch-matches';
import {account,admin,endpoint,RequestError} from '@/lib/server';
import {maxScanImageBytes,scanImageTypes,styleCodePattern,type SmartScanResult} from '@/lib/smartscan';
import {legacyGeminiKey,legacySmartScanEnabled} from '@/lib/smartscan-legacy-policy.mjs';

const imageInput=z.object({
  mimeType:z.enum(scanImageTypes),
  data:z.string().min(4).max(Math.ceil(maxScanImageBytes/3)*4).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
const input=z.object({
  code:z.string().trim().min(1).max(2048).optional(),
  label:z.string().trim().min(1).max(3000).optional(),
  image:imageInput.optional(),
  embedding:z.array(z.number().finite()).length(512).optional(),
}).refine(value=>value.code||value.label||value.image);

function catalogDetails(row:Record<string,unknown>):SmartScanResult{
  const price=row.retail_price_cents!=null?Number(row.retail_price_cents)/100:
    row.retail_price!=null?Number(row.retail_price):null;
  return {...details.parse({
    brand:row.brand,model:row.model??row.model_name,colorway:row.colorway,
    styleCode:row.style_code,retailPrice:price,description:row.description,
  }),source:'catalog',...(typeof row.reference_photo_path==='string'?{referencePhotoUrl:admin().storage.from('sneaker-photos').getPublicUrl(row.reference_photo_path).data.publicUrl}:{})};
}

function catalogRow(data:unknown,error:{code:string;message:string}|null){
  if(error && !['42P01','PGRST205'].includes(error.code)) console.error('SmartScan catalog lookup failed',error.code,error.message);
  return data&&typeof data==='object'&&!Array.isArray(data)?data as Record<string,unknown>:null;
}

async function lookupStyle(client:ReturnType<typeof admin>,styleCode:string){
  const {data,error}=await client.from('sneaker_catalog').select('*')
    .eq('review_status','approved').ilike('style_code',styleCode.replaceAll('_','\\_')).limit(2);
  return catalogRow(data?.length===1?data[0]:null,error);
}

function labelStyleCodes(label:string){
  const explicit=Array.from(label.matchAll(/\b(?:style(?:\s+code)?|sku|art(?:icle)?)[\s:#.-]+([a-z0-9][a-z0-9_/-]{2,31})\b/gi),match=>match[1]);
  const common=label.match(/\b(?:[A-Z]{2}\d{4}|\d{6})[ -]\d{3}\b|\b[A-Z]{2}\d{4}\b/gi)??[];
  return [...new Set([...explicit,...common.map(code=>code.replace(' ','-'))])].slice(0,5);
}

function validImage(image:z.infer<typeof imageInput>){
  const bytes=Buffer.from(image.data,'base64');
  if(bytes.length>maxScanImageBytes||bytes.toString('base64')!==image.data) return false;
  switch(image.mimeType){
    case 'image/jpeg': return bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff]));
    case 'image/png': return bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    case 'image/webp': return bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  }
}

async function visualMatch(client:ReturnType<typeof admin>, image:z.infer<typeof imageInput>, supplied?:number[]){
  // Optional inference provider: never call a paid endpoint implicitly.
  const url=process.env.SMARTSCAN_CLIP_ENDPOINT;
  const token=process.env.SMARTSCAN_CLIP_TOKEN;
  if(!url&&!supplied)return null;
  const response= supplied?null:await fetch(url!,{method:'POST',headers:{'Content-Type':image.mimeType,...(token?{Authorization:'Bearer '+token}:{})},body:Buffer.from(image.data,'base64'),signal:AbortSignal.timeout(8000)});
  if(response&&!response.ok)return null;
  const raw=supplied??await response!.json();
  const vector=Array.isArray(raw)&&Array.isArray(raw[0])?raw[0]:raw;
  if(!Array.isArray(vector)||vector.length!==512||!vector.every((n:unknown)=>typeof n==='number'&&Number.isFinite(n))||!vector.some(n=>n!==0))return null;
  const {data,error}=await client.rpc('smartscan_visual_matches',{query_embedding:JSON.stringify(vector),min_similarity:0.90});
  if(error||!data?.length)return null;
  if(data.length>1&&data[0].similarity-data[1].similarity<0.04)return null;
  const match=await client.from('sneaker_catalog').select('*').eq('id',data[0].catalog_id).eq('review_status','approved').maybeSingle();
  return catalogRow(match.data,match.error);
}

export const POST=endpoint(async request=>{
  // G4: closed by default. A configured Gemini key alone never opens
  // this unbounded-spend legacy route; see smartscan-legacy-policy.mjs.
  if(!legacySmartScanEnabled()) throw new RequestError('Legacy SmartScan is disabled. Use the public scanner.',503);
  const seller=await account();
  if(!seller.seller_verified) throw new RequestError('Complete seller verification to use SmartScan.',403);
  const raw=await request.text();
  if(raw.length>Math.ceil(maxScanImageBytes/3)*4+20000) throw new RequestError('Scan image is too large.',413);
  const payload=input.parse(JSON.parse(raw));
  if(payload.image&&!validImage(payload.image)) throw new RequestError('Choose a valid JPG, PNG, or WebP image.');
  const client=admin();
  async function matched(result:SmartScanResult){
    try {
      const releaseId=await findDropWatchRelease(client,result.brand,result.styleCode);
      return {result:releaseId?{...result,releaseId}:result};
    }catch{
      // Release lookup is optional and must not block scanning.
      return {result};
    }
  }
  if(payload.code){
    const {data,error}=await client.from('sneaker_catalog_barcode').select('sneaker_catalog(*)')
      .eq('barcode',payload.code).maybeSingle();
    const row=catalogRow(data?.sneaker_catalog??null,error);
    if(row?.review_status==='approved') return matched(catalogDetails(row));
  }
  const labelCodes=payload.label?labelStyleCodes(payload.label):[];
  const codes=[...(payload.code&&styleCodePattern.test(payload.code)?[payload.code]:[]),...labelCodes];
  for(const code of new Set(codes)){
    const row=await lookupStyle(client,code);
    if(row) return matched(catalogDetails(row));
  }
  if(payload.image){
    try{
      const row=await visualMatch(client,payload.image,payload.embedding);
      if(row)return matched(catalogDetails(row));
    }catch{console.warn('SmartScan visual lookup unavailable');}
  }
  const key=legacyGeminiKey();
  if(key){
    try{
      const result=await recognize(payload,key);
      if(result?.styleCode&&!codes.some(code=>code.toUpperCase()===result.styleCode!.toUpperCase())){
        const row=await lookupStyle(client,result.styleCode);
        if(row) return matched(catalogDetails(row));
      }
      if(result&&(result.brand||result.model||result.styleCode)) return matched({...result,source:'gemini'});
    }catch(error){
      console.error('SmartScan recognition failed',error instanceof Error?error.message:'Unknown error');
      if(labelCodes.length!==1) throw new RequestError(error instanceof Error&&/^(Gemini (returned|model discovery) HTTP \d+|No supported recognition model available)$/.test(error.message)?error.message:'AI recognition failed or timed out. Try again.',503);
    }
  }
  if(labelCodes.length===1) return matched({...details.parse({styleCode:labelCodes[0]}),source:'label'});
  return {result:null,message:!key&&payload.image?'AI recognition is unavailable. Enter the sneaker details manually.':'No sneaker match found. Try another scan or enter the details manually.'};
});
