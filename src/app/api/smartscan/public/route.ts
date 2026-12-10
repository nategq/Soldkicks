import {smartScanApprovedReferencesEnabled} from '@/lib/smartscan-reference-scope';
import {selectVisualCatalogMatch,visualSearchFloor,visualComparisonFloor} from '@/lib/smartscan-visual-policy';
import {applyCommunityVisualRank,issueVisualScanToken,smartScanCommunityEnabled,visualFingerprintBands} from '@/lib/smartscan-community';
import {paidVisionConfig,paidVisionIpKey,paidVisionSessionKey} from '@/lib/smartscan-paid-vision';
import {guestVisionEnabled} from '@/lib/smartscan-vision-policy';
import {scanCatalogFields,showScanEntry,type Entry} from '@/lib/public-smartscan-entry';
import {z} from 'zod';
import {endpoint,viewer} from '@/lib/server';
import {issueScanToken,normalizeScanVector,safeReferencePath,scanMatchQuery} from '@/lib/public-smartscan';
import {publicScanRequest} from '@/lib/public-smartscan-request';
import {scanStyleAliases,styleCodePattern} from '@/lib/smartscan';
import {findDropWatchRelease} from '@/lib/dropwatch-matches';

const input=z.object({
  code:z.string().trim().min(1).max(256).optional(),
  query:z.string().trim().min(2).max(64).optional(),
  embedding:z.array(z.number().finite()).length(512).optional(),
}).strict();
const exactArgs=(code:string)=>({p_barcode:code,
  p_styles:styleCodePattern.test(code)?scanStyleAliases(code).map(value=>value.toUpperCase()):[],
});
export const POST=endpoint(async request=>{
  const {client,key,secret,payload,exactRows}=await publicScanRequest(request,'lookup',16000,body=>{
    const parsed=input.safeParse(body);
    const code=parsed.data?.code;
    return code&&!parsed.data?.query&&!parsed.data?.embedding?exactArgs(code):undefined;
  });
  const {query,code,embedding}=input.parse(payload);
  const catalog=()=>client.from('sneaker_catalog').select(scanCatalogFields).eq('review_status','approved');
  const show=(row:Entry)=>showScanEntry(client,row);
  const canonicalize=async(rows:Entry[])=>{
    if(!rows.length||!smartScanCommunityEnabled())return rows;
    const aliases=await client.from('smartscan_catalog_aliases').select('duplicate_catalog_id,canonical_catalog_id')
      .eq('enabled',true).in('duplicate_catalog_id',rows.map(row=>row.id));
    if(!aliases.data?.length||aliases.error)return rows;
    const aliasMap=new Map(aliases.data.map(row=>[row.duplicate_catalog_id,row.canonical_catalog_id]));
    const canonical=await catalog().in('id',[...new Set(aliasMap.values())]);
    if(canonical.error)return rows;
    const members=new Map((canonical.data??[]).map(row=>[row.id,row]));
    const unique=new Map<string,Entry>();
    for(const row of rows){
      const target=members.get(aliasMap.get(row.id))??row;
      unique.set(target.id,target);
    }
    return [...unique.values()];
  };

  if(query){
    const term=scanMatchQuery(query.replace(/^(\d{6})_(\d{2})$/,'$1-$2'));
    if(term.length<2)return {matches:[]};
    const {data,error}=await catalog().or('style_code.ilike.%'+term+'%,model.ilike.%'+term+'%,brand.ilike.%'+term+'%')
      .order('model').order('id').limit(6);
    if(error)throw error;
    const rows=await canonicalize(data??[]);
    const {data:ranking}=rows.length?await client.rpc('public_smartscan_exact_rank',{p_ids:rows.map(row=>row.id)}):{data:null};
    const rank=new Map<string,number>((ranking??[]).map((item:{catalog_id:string;confirmations:number})=>[item.catalog_id,item.confirmations]));
    const exactStyle=(row:Entry)=>Number(row.style_code.toUpperCase()===term.toUpperCase());
    rows.sort((a,b)=>exactStyle(b)-exactStyle(a)||(rank.get(b.id)??0)-(rank.get(a.id)??0));
    return {matches:rows.map(row=>({...show(row),verificationToken:issueScanToken(secret,key,row.id,false)})),
      verificationToken:issueScanToken(secret,key,null,false)};
  }
  if(!code&&!embedding){
    const {data,error}=await catalog().not('image_embedding','is',null)
      .eq('embedding_model','openai/clip-vit-base-patch32').limit(1);
    const legacyReady=!error&&Boolean(data?.length);
    const angles=(!legacyReady&&smartScanApprovedReferencesEnabled())
      ?await client.from('smartscan_verified_angles').select('id,sneaker_catalog!inner(review_status)')
        .eq('approved',true).eq('sneaker_catalog.review_status','approved').limit(1)
      :null;
    if(!legacyReady&&!angles?.data?.length&&(error||angles?.error))throw error??angles?.error;
    return {matches:[],confidence:null,visualAvailable:legacyReady||Boolean(angles?.data?.length),visionAvailable:guestVisionEnabled(request),
      verificationToken:issueScanToken(secret,key,null,false)};
  }
  const pendingMatch=async(sku:string|null,vector:number[]|null)=>{
    if(!smartScanApprovedReferencesEnabled()||(!sku&&!vector))return undefined;
    const {data,error}=await client.rpc('smartscan_match_pending_crowd',{
      p_sku:sku,p_embedding:vector?JSON.stringify(vector):null,
    });
    if(error||!Array.isArray(data)||data.length!==1)return undefined;
    const row=data[0];
    return {brand:row.brand as string,model:row.model as string,colorway:row.colorway as string|null,
      sku:row.sku as string|null,approvals:row.approvals as number,id:row.submission_id as string};
  };
  let matched:Entry|null=null;
  let alternatives:ReturnType<typeof showScanEntryWithToken>[]=[];
  function showScanEntryWithToken(row:Entry,bands:string[]){
    return {...show(row),verificationToken:bands.length
      ?issueVisualScanToken(secret,key,row.id,bands):issueScanToken(secret,key,row.id,false)};
  }
  if(code){
    const fast=exactRows?{data:exactRows,error:null}:await client.rpc('smartscan_exact_codes',exactArgs(code));
    if(!fast.error){
      const rows=(fast.data??[]) as (Entry&{release_id?:string})[];
      if(rows.length>1)return {matches:[],confidence:null,ambiguousCode:true,verificationToken:issueScanToken(secret,key,null,false)};
      const row=rows[0];
      if(row){
        const canonical=(await canonicalize([row]))[0]??row;
        const releaseId=canonical.id===row.id?row.release_id:await findDropWatchRelease(client,canonical.brand,canonical.style_code).catch(()=>undefined);
        return {matches:[{...show(canonical),...(releaseId?{releaseId}:{})}],
        confidence:'exact',verificationToken:issueScanToken(secret,key,canonical.id,true)};
      }
      if(!embedding)return {matches:[],confidence:null,pending:await pendingMatch(styleCodePattern.test(code)?code:null,null),verificationToken:issueScanToken(secret,key,null,false)};
    }else if(fast.error.code!=='PGRST202')throw fast.error;
    // Compatibility for a deployment before the additive SQL is installed.
    if(fast.error){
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
        const rows=await canonicalize(found.flatMap(result=>result.data??[]));
        if(rows.length===1)matched=rows[0];
      }
    }
  }
  const exact=Boolean(matched);
  let evidence:string[]=[];
  const vector=embedding?normalizeScanVector(embedding):null;
  if(!matched&&vector){
    const queryArguments={query_embedding:JSON.stringify(vector),min_similarity:visualComparisonFloor};
    const references=smartScanApprovedReferencesEnabled()
      ?await client.rpc('smartscan_visual_reference_matches',queryArguments):null;
    const firstStage=references&&(!references.error||references.error.code!=='PGRST202')
      ?references:await client.rpc('smartscan_visual_matches',queryArguments);
    const {data,error}=firstStage;
    if(error)throw error;
    const preview=process.env.VERCEL_ENV==='preview'
      && process.env.NEXT_PUBLIC_SUPABASE_URL==='https://uorfkmptxsgwdkezacyc.supabase.co';
    let candidate=selectVisualCatalogMatch(data??[],preview);
    if(smartScanCommunityEnabled()){
      evidence=visualFingerprintBands(process.env.SMARTSCAN_FINGERPRINT_SECRET||secret,vector);
      if(data?.length&&evidence.length){
        // Fail open to the pre-existing vision ranking if the additive migration
        // is not installed or the learning store is temporarily unavailable.
        const learned=await client.rpc('smartscan_learning_rank',{p_ids:data.map((row:{catalog_id:string})=>row.catalog_id),p_bands:evidence});
        if(!learned.error)candidate=applyCommunityVisualRank(data,learned.data??[],preview);
      }
    }
    type VisualRow={catalog_id:string;similarity:number;reference_photo_path?:string};
    const nearest=(data??[]) as VisualRow[];
    const distinct=Array.from(new Set([...(candidate?[candidate]:[]),...nearest
      .filter(row=>Number.isFinite(row.similarity)&&row.similarity>=visualSearchFloor).map(row=>row.catalog_id)])).slice(0,4);
    if(distinct.length){
      const found=await catalog().in('id',distinct);
      if(found.error)throw found.error;
      const entries=new Map<string,Entry>((found.data??[]).map(row=>{
        const angle=nearest.find(item=>item.catalog_id===row.id)?.reference_photo_path;
        return [row.id,safeReferencePath(angle)?{...row,reference_photo_path:angle}:row];
      }));
      matched=candidate?entries.get(candidate)??null:null;
      const suggestions=distinct.filter(id=>id!==candidate).flatMap(id=>entries.get(id)??[]);
      const approved=await canonicalize(suggestions);
      alternatives=approved.filter(row=>row.id!==matched?.id).slice(0,3).map(row=>showScanEntryWithToken(row,evidence));
    }
  }
  if(matched)matched=(await canonicalize([matched]))[0]??matched;
  const releaseId=matched?await findDropWatchRelease(client,matched.brand,matched.style_code).catch(()=>undefined):undefined;
  let paidVisionToken:string|undefined;
  // Paid consent is offered only after a genuine no-match visual catalog lookup.
  const paid=!matched&&vector&&!code?paidVisionConfig(request):null;
  if(paid&&!request.signal.aborted){
    try{
      const user=await viewer();
      const actor=user?.email_confirmed_at&&user.is_anonymous===false?user.id:null;
      if(actor){
        const {data:eligible}=await client.rpc('soldkicks_smartscan_paid_eligible',{p_user:actor});
        if(eligible===true){
          const key=paidVisionSessionKey(secret,actor,paidVisionIpKey(secret,paid.ip));
          paidVisionToken=issueScanToken(secret,key,null,false);
        }
      }
    }catch{/* Optional paid access never breaks the free catalog. */}
  }
  const pending=!matched?await pendingMatch(code&&styleCodePattern.test(code)?code:null,vector):undefined;
  return {...(paidVisionToken?{paidVisionToken}:{}),pending,matches:matched?[{...show(matched),...(releaseId?{releaseId}:{})}]:[],alternatives,confidence:matched?(exact?'exact':'possible'):null,verificationToken:evidence.length
      ?issueVisualScanToken(secret,key,matched?.id??null,evidence):issueScanToken(secret,key,matched?.id??null,exact)};
},true);
