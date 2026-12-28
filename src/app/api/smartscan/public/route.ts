import {smartScanApprovedReferencesEnabled} from '@/lib/smartscan-reference-scope';
import {selectVisualCatalogMatch,visualSearchFloor,visualComparisonFloor} from '@/lib/smartscan-visual-policy';
import {applyCommunityVisualRank,issueVisualScanToken,smartScanCommunityEnabled,visualFingerprintBands} from '@/lib/smartscan-community';
import {paidVisionConfig,paidVisionIpKey,paidVisionSessionKey} from '@/lib/smartscan-paid-vision';
import {guestVisionEnabled} from '@/lib/smartscan-vision-policy';
import {scanCatalogFields,showScanEntry,type Entry} from '@/lib/public-smartscan-entry';
import {z} from 'zod';
import {endpoint,RequestError,viewer} from '@/lib/server';
import {issueScanToken,normalizeScanVector,safeReferencePath,scanMatchQuery} from '@/lib/public-smartscan';
import {publicScanRequest} from '@/lib/public-smartscan-request';
import {scanStyleAliases,styleCodePattern} from '@/lib/smartscan';
import {catalogRowPassesFilters,combineVisualMatches,normalizeStyleCode,rankCatalogMatches,
  tokenizeSearchQuery,validateSearchFilters} from '@/lib/smartscan-search.mjs';
import {findDropWatchRelease} from '@/lib/dropwatch-matches';

// How the returned match was found. Identification only, never authenticity:
// 'style_code'/'barcode' are exact code lookups, 'visual' passed the visual
// thresholds, 'similar' means only alternatives cleared the search floor,
// 'search' is a manual catalog search result, 'none' is no match.
type MatchReason='style_code'|'barcode'|'visual'|'similar'|'search'|'none';

const embeddingInput=z.array(z.number().finite()).length(512);
const input=z.object({
  code:z.string().trim().min(1).max(256).optional(),
  query:z.string().trim().min(2).max(64).optional(),
  embedding:embeddingInput.optional(),
  // Multi-angle capture: up to three angle embeddings total (with the
  // single-embedding field), combined best-score-per-identity server-side.
  embeddings:z.array(embeddingInput).min(1).max(3).optional(),
  category:z.string().trim().min(1).max(32).optional(),
  releaseFrom:z.string().trim().max(10).optional(),
  releaseTo:z.string().trim().max(10).optional(),
  releaseYear:z.number().int().optional(),
}).strict();
const exactArgs=(code:string)=>({p_barcode:code,
  p_styles:styleCodePattern.test(code)?scanStyleAliases(code).map(value=>value.toUpperCase()):[],
});
export const POST=endpoint(async request=>{
  // Body bound covers three 512-dimension angle embeddings; still bounded
  // and rate-admitted before any catalog work.
  const {client,key,secret,payload,exactRows}=await publicScanRequest(request,'lookup',65536,body=>{
    const parsed=input.safeParse(body);
    const code=parsed.data?.code;
    const plain=parsed.data&&!parsed.data.query&&!parsed.data.embedding&&!parsed.data.embeddings
      &&!parsed.data.category&&!parsed.data.releaseFrom&&!parsed.data.releaseTo
      &&parsed.data.releaseYear===undefined;
    return code&&plain?exactArgs(code):undefined;
  });
  const {query,code,embedding,embeddings,category,releaseFrom,releaseTo,releaseYear}=input.parse(payload);
  const angleEmbeddings=[...(embedding?[embedding]:[]),...(embeddings??[])];
  if(angleEmbeddings.length>3)
    throw new RequestError('Send at most three angle embeddings.',400);
  const {filters,errors:filterErrors}=validateSearchFilters({category,releaseFrom,releaseTo,releaseYear});
  if(filterErrors.length)throw new RequestError(filterErrors[0],400);
  const hasFilters=Boolean(filters.category||filters.releaseFrom||filters.releaseTo);
  if(hasFilters&&!query)
    throw new RequestError('Category and release-date filters apply to catalog search; send a query with them.',400);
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
    const term=scanMatchQuery(query);
    if(term.length<2)return {matches:[],matchReason:'none' as MatchReason};
    const tokens=tokenizeSearchQuery(term).slice(0,6);
    if(!tokens.length)return {matches:[],matchReason:'none' as MatchReason};
    const filtered=()=>{
      let builder=catalog();
      if(filters.category)builder=builder.eq('footwear_category',filters.category);
      if(filters.releaseFrom)builder=builder.gte('release_date',filters.releaseFrom);
      if(filters.releaseTo)builder=builder.lte('release_date',filters.releaseTo);
      return builder;
    };
    // Per-token candidates across brand/model/colorway/style code, unioned
    // and ranked in memory: "Nike Dunk Panda" and colorway-only queries
    // match, and the best row cannot be cut by a pre-rank limit. Tokens
    // are alphanumeric only, so they cannot break out of the or() filter.
    const searches=tokens.map(token=>filtered()
      .or('style_code.ilike.%'+token+'%,model.ilike.%'+token+'%,brand.ilike.%'+token+'%,colorway.ilike.%'+token+'%')
      .order('model').order('id').limit(24));
    // A separator-variant style code (DD1391_100, DD1391100) also gets an
    // exact alias lookup so the exact row is always in the candidate set.
    const styleLike=/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(term)&&/\d/.test(term)
      &&normalizeStyleCode(term).length>=5;
    const aliasSearches=styleLike?scanStyleAliases(term).map(value=>
      filtered().ilike('style_code',value.replaceAll('_','\\_').replaceAll('%','\\%')).limit(2)):[];
    const results=await Promise.all([...searches,...aliasSearches]);
    for(const result of results)if(result.error)throw result.error;
    const union=new Map<string,Entry>();
    for(const result of results)for(const row of result.data??[])union.set(row.id,row);
    const canonical=await canonicalize([...union.values()]);
    const rows=canonical.filter(row=>catalogRowPassesFilters(row,filters));
    const {data:ranking}=rows.length?await client.rpc('public_smartscan_exact_rank',{p_ids:rows.map(row=>row.id)}):{data:null};
    const rank=new Map<string,number>((ranking??[]).map((item:{catalog_id:string;confirmations:number})=>[item.catalog_id,item.confirmations]));
    const matches=rankCatalogMatches(rows,term,rank).slice(0,6);
    return {matches:matches.map(row=>({...show(row),verificationToken:issueScanToken(secret,key,row.id,false)})),
      matchReason:(matches.length?'search':'none') as MatchReason,
      verificationToken:issueScanToken(secret,key,null,false)};
  }
  if(!code&&!angleEmbeddings.length){
    const {data,error}=await catalog().not('image_embedding','is',null)
      .eq('embedding_model','openai/clip-vit-base-patch32').limit(1);
    const legacyReady=!error&&Boolean(data?.length);
    const angles=(!legacyReady&&smartScanApprovedReferencesEnabled())
      ?await client.from('smartscan_verified_angles').select('id,sneaker_catalog!inner(review_status)')
        .eq('approved',true).eq('sneaker_catalog.review_status','approved').limit(1)
      :null;
    if(!legacyReady&&!angles?.data?.length&&(error||angles?.error))throw error??angles?.error;
    return {matches:[],confidence:null,matchReason:'none' as MatchReason,visualAvailable:legacyReady||Boolean(angles?.data?.length),visionAvailable:guestVisionEnabled(request),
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
  let exactReason:MatchReason|null=null;
  let alternatives:ReturnType<typeof showScanEntryWithToken>[]=[];
  function showScanEntryWithToken(row:Entry,bands:string[]){
    return {...show(row),verificationToken:bands.length
      ?issueVisualScanToken(secret,key,row.id,bands):issueScanToken(secret,key,row.id,false)};
  }
  if(code){
    const fast=exactRows?{data:exactRows,error:null}:await client.rpc('smartscan_exact_codes',exactArgs(code));
    if(!fast.error){
      const rows=(fast.data??[]) as (Entry&{release_id?:string})[];
      if(rows.length>1)return {matches:[],confidence:null,ambiguousCode:true,matchReason:'none' as MatchReason,verificationToken:issueScanToken(secret,key,null,false)};
      const row=rows[0];
      if(row){
        const canonical=(await canonicalize([row]))[0]??row;
        const releaseId=canonical.id===row.id?row.release_id:await findDropWatchRelease(client,canonical.brand,canonical.style_code).catch(()=>undefined);
        // A code equal to the matched style code (any separator form) came
        // from the box label / typed SKU; anything else matched as barcode.
        const matchReason:MatchReason=normalizeStyleCode(code)&&normalizeStyleCode(code)===normalizeStyleCode(row.style_code)
          ?'style_code':'barcode';
        return {matches:[{...show(canonical),...(releaseId?{releaseId}:{})}],
        confidence:'exact',matchReason,verificationToken:issueScanToken(secret,key,canonical.id,true)};
      }
      if(!angleEmbeddings.length)return {matches:[],confidence:null,matchReason:'none' as MatchReason,pending:await pendingMatch(styleCodePattern.test(code)?code:null,null),verificationToken:issueScanToken(secret,key,null,false)};
    }else if(fast.error.code!=='PGRST202')throw fast.error;
    // Compatibility for a deployment before the additive SQL is installed.
    if(fast.error){
      const {data,error}=await client.from('sneaker_catalog_barcode').select('catalog_id').eq('barcode',code).maybeSingle();
      if(error)throw error;
      if(data){
        const found=await catalog().eq('id',data.catalog_id).maybeSingle();
        if(found.error)throw found.error;
        matched=found.data;
        if(matched)exactReason='barcode';
      }
      if(!matched&&styleCodePattern.test(code)){
        const found=await Promise.all(scanStyleAliases(code).map(value=>
          catalog().ilike('style_code',value.replaceAll('_','\\_')).limit(2)));
        for(const result of found)if(result.error)throw result.error;
        const rows=await canonicalize(found.flatMap(result=>result.data??[]));
        // Separator variants that collide with distinct rows fail closed.
        const unique=[...new Map(rows.map(row=>[row.id,row])).values()];
        if(unique.length===1){matched=unique[0];exactReason='style_code';}
      }
    }
  }
  const exact=Boolean(matched);
  let evidence:string[]=[];
  const vectors=angleEmbeddings.map(value=>normalizeScanVector(value)).filter((value):value is number[]=>Boolean(value));
  const vector=vectors[0]??null;
  if(!matched&&vectors.length){
    type VisualRow={catalog_id:string;similarity:number;reference_photo_path?:string};
    const visualRows=async(angleVector:number[]):Promise<VisualRow[]>=>{
      const queryArguments={query_embedding:JSON.stringify(angleVector),min_similarity:visualComparisonFloor};
      const references=smartScanApprovedReferencesEnabled()
        ?await client.rpc('smartscan_visual_reference_matches',queryArguments):null;
      const firstStage=references&&(!references.error||references.error.code!=='PGRST202')
        ?references:await client.rpc('smartscan_visual_matches',queryArguments);
      if(firstStage.error)throw firstStage.error;
      return (firstStage.data??[]) as VisualRow[];
    };
    // Multi-angle: best similarity per catalog identity across angles,
    // then the unchanged visual thresholds decide the match.
    const data=combineVisualMatches(await Promise.all(vectors.map(visualRows)));
    const preview=process.env.VERCEL_ENV==='preview'
      && process.env.NEXT_PUBLIC_SUPABASE_URL==='https://uorfkmptxsgwdkezacyc.supabase.co';
    let candidate=selectVisualCatalogMatch(data,preview);
    if(smartScanCommunityEnabled()){
      evidence=vector?visualFingerprintBands(process.env.SMARTSCAN_FINGERPRINT_SECRET||secret,vector):[];
      if(data.length&&evidence.length){
        // Fail open to the pre-existing vision ranking if the additive migration
        // is not installed or the learning store is temporarily unavailable.
        const learned=await client.rpc('smartscan_learning_rank',{p_ids:data.map(row=>row.catalog_id),p_bands:evidence});
        if(!learned.error)candidate=applyCommunityVisualRank(data,learned.data??[],preview);
      }
    }
    const nearest=data;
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
  const matchReason:MatchReason=matched?(exactReason??'visual'):alternatives.length?'similar':'none';
  return {...(paidVisionToken?{paidVisionToken}:{}),pending,matches:matched?[{...show(matched),...(releaseId?{releaseId}:{})}]:[],alternatives,confidence:matched?(exact?'exact':'possible'):null,matchReason,verificationToken:evidence.length
      ?issueVisualScanToken(secret,key,matched?.id??null,evidence):issueScanToken(secret,key,matched?.id??null,exact)};
},true);
