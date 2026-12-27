import {hasSoldKicksAdminAccess} from '../../../lib/soldkicks-admin-access.mjs';
import {footwearLibraryEnabled,footwearLibraryPath,footwearLibrarySuggestionsEnabled} from '@/lib/footwear-library-rollout';
import {footwearLibraryCheckoutMode} from '@/lib/footwear-library';
import {admin,viewer} from '@/lib/server';
import {revalidatePath} from 'next/cache';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import {Fragment} from 'react';
import CrowdCatalogQueue from './crowd-queue';
import {createHash} from 'node:crypto';
import {smartScanApprovedReferencesEnabled} from '@/lib/smartscan-reference-scope';
import Image from 'next/image';
import {footwearLibraryReferenceUrl} from '@/lib/footwear-library-filters';
import ReferencePhotoCredit from '@/components/ReferencePhotoCredit';
import {z} from 'zod';
import CatalogReferenceInput from '@/components/CatalogReferenceInput';
import {normalizeScanVector,safeReferencePath} from '@/lib/public-smartscan';
import {catalogVector,coverageRatio,parseLearningStats} from './learning-report';
import {assertIdentityEditPreservesAngles} from './identity-preservation';
import {verifiedProductUrl} from '@/lib/smartscan-manufacturer.mjs';
import {evaluateCatalogMutation} from '@/lib/smartscan-catalog-admin-policy.mjs';
import {catalogPreprocessAccepted,selectSeedCandidates,smartScanSeedingEnabled} from '@/lib/smartscan-seed-policy.mjs';
export const dynamic='force-dynamic';
const learningSandbox=()=>process.env.VERCEL_ENV==='preview'&&process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')==='https://uorfkmptxsgwdkezacyc.supabase.co';
async function authorize(){
 const user=await viewer();
 if(!user||!hasSoldKicksAdminAccess(user))redirect('/admin');
 return user;
}
// G3 audit trail (supabase/release-candidates/soldkicks-smartscan-catalog-audit.sql).
// Locked-entry mutations fail closed until the audit table exists; other
// mutations log the failure rather than blocking routine catalog work.
async function writeCatalogAudit(entry:{catalogId:string|null,actorId:string,action:string,before:unknown,after:unknown,reason?:string|null},required=false){
 const {error}=await admin().from('smartscan_catalog_audit').insert({
  catalog_id:entry.catalogId,actor_id:entry.actorId,action:entry.action,
  before:entry.before??null,after:entry.after??null,reason:entry.reason?.trim()||null,
 });
 if(error){
  if(required)throw new Error('Catalog audit log is unavailable; the locked-entry change was not made. Apply the audit release candidate first.');
  console.error('SmartScan catalog audit write failed',error.code);
 }
}
const upcMessages:Record<string,string>={
 mapped:'UPC mapped without changing the catalog entry.',
 already_mapped:'That UPC is already mapped to this entry.',
 conflict:'That UPC or its equivalent has a conflicting mapping. No changes were made.',
 invalid:'Enter the printed UPC-A or EAN-13 and size as shown on the verified box label.',
 stale:'That catalog entry changed or is no longer approved. Review it before trying again.',
 unavailable:'UPC review is not available in this isolated Preview.',
};
async function mapReviewedUpc(form:FormData){
 'use server';
 const reviewer=await authorize();
 if(!learningSandbox())redirect('/admin/catalog');
 const draft=z.object({
   id:z.uuid(),style:z.string().min(1).max(64),barcode:z.string().trim().regex(/^(?:[0-9]{12}|[0-9]{13})$/),
   size:z.string().trim().regex(/^(?:US (?:Men|Women|Kids|Unisex)|EU|UK) [0-9]{1,2}(?:[.][0-9])?$/),
 }).safeParse(Object.fromEntries(['id','style','barcode','size'].map(key=>[key,form.get(key)])));
 if(!draft.success||form.get('reviewed_label')!=='on')redirect('/admin/catalog?upc=invalid#upc-result');
 const {id,style,barcode,size}=draft.data;
 const {data,error}=await admin().rpc('smartscan_map_reviewed_upc',{
   p_catalog:id,p_style:style,p_barcode:barcode,p_size:size,p_reviewer:reviewer.id,
 });
 const result=!error&&typeof data==='string'&&Object.hasOwn(upcMessages,data)?data:'unavailable';
 revalidatePath('/admin/catalog');
 redirect('/admin/catalog?'+new URLSearchParams({q:style,upc:result})+'#upc-result');
}
function ReviewedUpcForm({id,style}:{id:string;style:string}){
 return <details className="panel space-y-2">
  <summary>Map verified box UPC for {style}</summary>
  <form action={mapReviewedUpc} className="grid gap-2">
   <input type="hidden" name="id" value={id}/><input type="hidden" name="style" value={style}/>
   <label>Printed UPC-A or EAN-13<input required name="barcode" inputMode="numeric" pattern="[0-9]{12,13}" maxLength={13}/></label>
   <label>Size on label (e.g. US Men 10.5)<input required name="size" maxLength={20}/></label>
   <label><input type="checkbox" required name="reviewed_label"/> I verified the barcode, exact style code, and size together on the box label or an authorized variant feed.</label>
   <button className="primary justify-self-start" type="submit">Map verified UPC</button>
  </form>
 </details>;
}
const angleChoices=['lateral','medial','front','heel','top','other'] as const;
const angleMessages:Record<string,string>={
 saved:'Approved alternate view added. The main catalog photo is unchanged.',
 duplicate:'This reference photo is already indexed.',
 stale:'The exact approved style changed. No alternate view was added.',
 invalid:'Choose a distinct rights-cleared shoe photo, wait for on-device indexing, and confirm the rights check.',
 unavailable:'The alternate view could not be saved. The main reference is unchanged.',
};
async function saveApprovedAngle(form:FormData){
 'use server';
 const actor=await authorize();
 if(!smartScanApprovedReferencesEnabled())redirect('/admin/catalog');
 const row=z.object({id:z.uuid(),style:z.string().min(1).max(64),view:z.enum(angleChoices)})
   .safeParse(Object.fromEntries(['id','style','view'].map(key=>[key,form.get(key)])));
 if(!row.success)redirect('/admin/catalog?angle=invalid#angle-result');
 const {id,style,view}=row.data;
 const done=(result:string):never=>redirect('/admin/catalog?'+new URLSearchParams({q:style,angle:result})+'#angle-result');
 const photo=form.get('reference_photo'),raw=form.get('reference_vector');
 if(form.get('photo_rights')!=='on'||!(photo instanceof File)||photo.type!=='image/jpeg'||photo.size<8||photo.size>750000
   ||typeof raw!=='string'||!raw||raw.length>16000)return done('invalid');
 let vector:number[]|null=null;
 try{vector=normalizeScanVector(z.array(z.number().finite()).length(512).parse(JSON.parse(raw)));}catch{/* no write */}
 if(vector&&!catalogPreprocessAccepted(form.get('reference_preprocess')))return done('invalid');
 const bytes=new Uint8Array(await photo.arrayBuffer());
 if(!vector||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)return done('invalid');
 const client=admin();
 const match=()=>client.from('sneaker_catalog').select('id,reference_photo_path').eq('id',id).eq('style_code',style).eq('review_status','approved').maybeSingle();
 const before=await match();
 if(before.error)return done('unavailable');
 if(!before.data)return done('stale');
 const hash=createHash('sha256').update(bytes).digest('hex');
 const path='catalog/angle-'+hash+'.jpg';
 const seen=await client.from('smartscan_verified_angles').select('id').eq('reference_photo_path',path).maybeSingle();
 if(seen.error)return done('unavailable');
 if(seen.data||path===before.data.reference_photo_path)return done('duplicate');
 const bucket=client.storage.from('sneaker-photos');
 const put=await bucket.upload(path,bytes,{contentType:'image/jpeg',upsert:false});
 if(put.error&&!/duplicate|already exists/i.test(put.error.message))return done('unavailable');
 const stored=await bucket.download(path);
 if(stored.error||createHash('sha256').update(new Uint8Array(await stored.data.arrayBuffer())).digest('hex')!==hash)return done('unavailable');
 const after=await match();
 if(after.error)return done('unavailable');
 if(!after.data||after.data.reference_photo_path!==before.data.reference_photo_path)return done('stale');
 const save=await client.from('smartscan_verified_angles').insert({
   catalog_id:id,viewpoint:view,reference_photo_path:path,image_embedding:JSON.stringify(vector),
   embedding_model:'openai/clip-vit-base-patch32',approved:true,approved_at:new Date().toISOString(),
   provenance:'SoldKicks admin approved this distinct exact-style photo for public catalog display and local visual indexing.',
 });
 if(save.error)return done(save.error.code==='23505'?'duplicate':'unavailable');
 await writeCatalogAudit({catalogId:id,actorId:actor.id,action:'add_angle',before:null,
  after:{style_code:style,viewpoint:view,reference_photo_path:path,photo_sha256:hash,
   preprocess_version:typeof form.get('reference_preprocess')==='string'?String(form.get('reference_preprocess')):null}});
 revalidatePath('/admin/catalog');
 return done('saved');
}
function ApprovedAngleForm({id,style}:{id:string;style:string}){
 return <details className="panel space-y-2">
  <summary>Add approved alternate photo for {style}</summary>
  <form action={saveApprovedAngle} className="grid gap-2">
   <input type="hidden" name="id" value={id}/><input type="hidden" name="style" value={style}/>
   <label>Photo angle<select name="view" defaultValue="other"><option value="other">Other verified view</option><option value="lateral">Outer side</option><option value="medial">Inner side</option><option value="front">Front</option><option value="heel">Heel</option><option value="top">Top</option></select></label>
   <CatalogReferenceInput/>
   <label><input type="checkbox" required name="photo_rights"/> This is a separate photo of this exact style and is cleared for public display and visual indexing.</label>
   <button className="primary justify-self-start" type="submit">Save approved alternate photo</button>
  </form>
 </details>;
}
async function mutate(form:FormData){
 'use server';
 const actor=await authorize();
 const id=z.uuid().parse(form.get('id'));
 const action=z.enum(['save','approve','delete','reject']).parse(form.get('action'));
 const client=admin();
 const {data:previous,error:readError}=await client.from('sneaker_catalog')
  .select('brand,model,colorway,style_code,description,review_status,verified_by_admin,reference_photo_path,embedding_model,retail_price_cents')
  .eq('id',id).single();
 if(readError||!previous)throw new Error('Catalog entry unavailable');
 const unlockReason=typeof form.get('unlock_reason')==='string'?String(form.get('unlock_reason')).slice(0,400):null;
 const policyInput={
  action,previous,sandbox:learningSandbox(),
  unlockVerified:form.get('unlock_verified')==='on',unlockReason,
  typedStyleCode:typeof form.get('confirm_style_code')==='string'?String(form.get('confirm_style_code')):null,
 };
 if(action==='delete'){
  const decision=evaluateCatalogMutation(policyInput);
  if(!decision.ok)throw new Error(decision.error);
  await writeCatalogAudit({catalogId:id,actorId:actor.id,action:'delete',before:previous,after:null,reason:unlockReason},decision.locked);
  const {error}=await client.from('sneaker_catalog').delete().eq('id',id);
  if(error)throw new Error('Catalog deletion failed');
  revalidatePath('/admin/catalog');
  return;
 }
 const fields=z.object({brand:z.string().trim().min(1).max(64),model:z.string().trim().min(1).max(100),colorway:z.string().trim().max(150),style_code:z.string().trim().min(1).max(64),description:z.string().trim().max(1800)}).parse(Object.fromEntries(['brand','model','colorway','style_code','description'].map(k=>[k,form.get(k)])));
 const photo=form.get('reference_photo');
 const hasPhoto=photo instanceof File&&photo.size>0;
 const changed=previous.brand!==fields.brand||previous.model!==fields.model||(previous.colorway??'')!==fields.colorway||previous.style_code!==fields.style_code;
 // Parse the supplied vector before the policy check so a photo without a
 // usable embedding cannot silently replace an existing indexed reference.
 let referenceVector:number[]|null=null;
 if(hasPhoto){
  const raw=form.get('reference_vector');
  if(typeof raw==='string'&&raw&&raw.length<=16_000){
   try{
    referenceVector=normalizeScanVector(z.array(z.number().finite()).length(512).parse(JSON.parse(raw)));
   }catch{throw new Error('The visual reference is invalid. Re-select the photo.');}
  }
  if(referenceVector&&!catalogPreprocessAccepted(form.get('reference_preprocess')))
   throw new Error('The visual reference used unexpected preprocessing. Re-select the photo.');
 }
 const decision=evaluateCatalogMutation({...policyInput,identityChanged:changed,
  hasReplacementPhoto:hasPhoto,hasReplacementVector:Boolean(referenceVector)});
 if(!decision.ok)throw new Error(decision.error);
 // Check before any asset upload or catalog write. A concurrent transactional
 // reidentity workflow would also need to lock this row and its angle approval.
 await assertIdentityEditPreservesAngles(smartScanApprovedReferencesEnabled(),changed,()=>client.from('smartscan_verified_angles')
   .select('id').eq('catalog_id',id).eq('approved',true).limit(1));
 let referencePhotoPath:string|undefined;
 let photoSha256:string|null=null;
 if(hasPhoto){
   const ext:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
   if(!ext[photo.type]||photo.size>750000||form.get('photo_rights')!=='on')throw new Error('Upload an authorized JPG, PNG or WebP under 750 KB.');
   const bytes=new Uint8Array(await photo.arrayBuffer());
   const valid=photo.type==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:photo.type==='image/png'?bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71:String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
   if(!valid)throw new Error('Invalid reference image.');
   photoSha256=createHash('sha256').update(bytes).digest('hex');
   // Generic catalog permission is not a license for another public surface.
   // Only newly uploaded files with an explicit DropWatch attestation get this provenance marker.
   referencePhotoPath='catalog/'+(form.get('dropwatch_photo_rights')==='on'?'dropwatch-approved-':'')+crypto.randomUUID()+'.'+ext[photo.type];
   const {error}=await client.storage.from('sneaker-photos').upload(referencePhotoPath,bytes,{contentType:photo.type,upsert:false});
   if(error)throw new Error('Reference photo upload failed');
 }
 const retail=String(form.get('retail_price')??'').trim();
 const retailPrice=retail?z.coerce.number().positive().max(10000).parse(retail):null;
 const reviewStatus=decision.forcePending?'pending':action==='approve'?'approved':action==='reject'?'rejected':undefined;
 const update={...fields,retail_price_cents:retailPrice===null?null:Math.round(retailPrice*100),
  ...(referencePhotoPath?{reference_photo_path:referencePhotoPath}:changed?{reference_photo_path:null}:{}),
  ...(referencePhotoPath||changed?{image_embedding:referenceVector?JSON.stringify(referenceVector):null,embedding_model:referenceVector?'openai/clip-vit-base-patch32':null}:{}),
  ...(reviewStatus?{review_status:reviewStatus}:{}),
  ...(decision.clearVerified?{verified_by_admin:false}:{})};
 if(decision.locked)
  await writeCatalogAudit({catalogId:id,actorId:actor.id,action:'unlock_'+action,before:previous,
   after:{...fields,review_status:reviewStatus??previous.review_status,verified_by_admin:!decision.clearVerified,
    reference_photo_path:referencePhotoPath??previous.reference_photo_path,photo_sha256:photoSha256,
    preprocess_version:typeof form.get('reference_preprocess')==='string'?String(form.get('reference_preprocess')):null},
   reason:unlockReason},true);
 const {error}=await client.from('sneaker_catalog').update(update).eq('id',id);
 if(error)throw new Error('Catalog update failed');
 if(!decision.locked)
  await writeCatalogAudit({catalogId:id,actorId:actor.id,action,before:previous,
   after:{...fields,review_status:reviewStatus??previous.review_status,
    reference_photo_path:referencePhotoPath??previous.reference_photo_path,photo_sha256:photoSha256,
    preprocess_version:typeof form.get('reference_preprocess')==='string'?String(form.get('reference_preprocess')):null}});
 revalidatePath('/admin/catalog');
}
async function reviewPublicCandidate(form:FormData){
 'use server';
 await authorize();
 const id=z.uuid().parse(form.get('scan_id'));
 const review=form.get('review');
 if(review==='approve-education'||review==='reject-education'){
   if(!learningSandbox())throw new Error('Learning review is available only in the isolated Sandbox Preview.');
   if(review==='approve-education'&&form.get('verified_identity')!=='on')
     throw new Error('Verify against trusted product information before approving a correction.');
   const {data,error}=await admin().rpc('smartscan_admin_review_feedback',{p_feedback:id,p_decision:review==='approve-education'?'approve':'reject'});
   if(error||data!==true)throw new Error('Could not review this match. Check that the canonical catalog identity is approved.');
   revalidatePath('/admin/catalog');
   return;
 }
 if(form.get('review')==='approve-size'){
   const {data,error}=await admin().rpc('public_smartscan_review_size',{p_scan:id});
   if(error||data!==true)throw new Error('Could not verify the size tag for this approved catalog match.');
   revalidatePath('/admin/catalog');
   return;
 }
 const {error}=await admin().from('public_smartscan_feedback_queue')
   .update({reviewed_at:new Date().toISOString()}).eq('scan_id',id).eq('outcome','queued').is('reviewed_at',null);
 if(error)throw new Error('Could not mark the candidate reviewed.');
 revalidatePath('/admin/catalog');
}
async function stageCatalogReference(form:FormData){
 'use server';
 const actor=await authorize();
 const row=z.object({
   brand:z.string().trim().min(1).max(64),model:z.string().trim().min(1).max(100),
   colorway:z.string().trim().max(150),style_code:z.string().trim().toUpperCase().regex(/^(?=[A-Z0-9-]*[0-9])[A-Z0-9]{3,19}(?:-[A-Z0-9]{2,8})?$/),
   source:z.url().max(440),
 }).parse(Object.fromEntries(['brand','model','colorway','style_code','source'].map(key=>[key,form.get(key)])));
 const source=verifiedProductUrl(row.brand,row.source,row.style_code);
 if(!source||form.get('identity_verified')!=='on')
   throw new Error('Use a supported manufacturer product page and verify the exact model and SKU before staging.');
 const result=await admin().from('sneaker_catalog').insert({brand:row.brand,model:row.model,colorway:row.colorway||null,
   style_code:row.style_code,description:'Product identity: '+source,review_status:'pending'}).select('id').single();
 if(result.error?.code==='23505')throw new Error('That SKU already has a catalog entry. Review the existing entry instead.');
 if(result.error||!result.data)throw new Error('Catalog entry could not be staged.');
 await writeCatalogAudit({catalogId:result.data.id,actorId:actor.id,action:'stage',before:null,
  after:{brand:row.brand,model:row.model,style_code:row.style_code,review_status:'pending',source}});
 revalidatePath('/admin/catalog');
 redirect('/admin/catalog?staged=1');
}
function StageCatalogReference(){
 return <details className="panel"><summary className="cursor-pointer font-semibold">Stage a verified SKU for review</summary>
  <form action={stageCatalogReference} className="mt-3 grid gap-3 sm:grid-cols-2">
   <p className="muted text-sm sm:col-span-2">Use candidate suggestions as leads. Match the exact model and printed style code to the manufacturer before adding a pending entry. This never publishes a listing.</p>
   <label>Brand<input name="brand" maxLength={64} required/></label>
   <label>Model<input name="model" maxLength={100} required/></label>
   <label>Style code<input name="style_code" maxLength={28} required/></label>
   <label>Colorway (optional)<input name="colorway" maxLength={150}/></label>
   <label className="sm:col-span-2">Manufacturer product URL<input name="source" type="url" maxLength={440} required/></label>
   <label className="sm:col-span-2"><input name="identity_verified" type="checkbox" required/> I verified the exact model and SKU from this source.</label>
   <button className="primary justify-self-start" type="submit">Stage pending catalog entry</button>
  </form>
 </details>;
}

async function PublicCandidates(){
 const client=admin();
 const {data,error}=await client.from('public_smartscan_feedback_queue')
  .select('scan_id,catalog_id,selected_catalog_id,proposed_model,proposed_style,proposed_size_tag,action,created_at')
  .eq('outcome','queued').is('reviewed_at',null).order('created_at').limit(20);
 const ids=[...new Set((data??[]).flatMap(row=>[row.catalog_id,row.selected_catalog_id]).filter(Boolean))];
 const names=new Map<string,string>();
 if(ids.length){
   const {data:references}=await client.from('sneaker_catalog').select('id,brand,model,style_code').in('id',ids);
   for(const row of references??[])names.set(row.id,`${row.brand} ${row.model} (${row.style_code})`);
 }
 return <section className="panel space-y-3" aria-label="Saved Candidates Review Queue">
  <h2>Saved Candidates Review Queue</h2><p className="muted text-sm">Public scan suggestions. Verify identity separately and use the catalog editor to make changes. Marking a suggestion reviewed does not publish or change a catalog entry.</p>
  {error?<p>Public scan review is temporarily unavailable.</p>:!data?.length?<p>No public suggestions to review.</p>:data.map(row=><form className="rounded border border-zinc-700 p-3" key={row.scan_id} action={reviewPublicCandidate}>
   <input type="hidden" name="scan_id" value={row.scan_id}/><p className="font-semibold">{row.action==='approve'?'Visual match confirmation':'Suggested correction'}</p>
   <p>Scanned match: {names.get(row.catalog_id)??'Unknown'}</p>
   {row.action==='edit'&&<p>Suggestion: {names.get(row.selected_catalog_id)??[row.proposed_model,row.proposed_style].filter(Boolean).join(' · ')}</p>}
   {row.proposed_size_tag&&<p>Suggested size tag: {row.proposed_size_tag}</p>}
   {learningSandbox()&&<label className="block text-sm"><input type="checkbox" name="verified_identity"/> I verified this identification against trusted product information.</label>}
   <div className="mt-2 flex flex-wrap gap-2">
     {learningSandbox()&&<><button type="submit" name="review" value="approve-education">Approve for learning</button><button type="submit" name="review" value="reject-education">Reject suggestion</button></>}
     <button type="submit" name="review" value="dismiss">Mark reviewed</button>
     {row.proposed_size_tag&&row.selected_catalog_id&&<button type="submit" name="review" value="approve-size">Approve size tag for selected model</button>}
   </div>
  </form>)}
 </section>;
}
async function stageMerge(form:FormData){
 'use server';
 await authorize();
 if(!learningSandbox())throw new Error('Merge drafts are available only in the isolated Sandbox Preview.');
 const input=z.object({duplicate:z.uuid(),canonical:z.uuid(),reason:z.string().trim().min(12).max(400)}).parse({
   duplicate:form.get('duplicate'),canonical:form.get('canonical'),reason:form.get('reason'),
 });
 if(input.duplicate===input.canonical||form.get('same_identity')!=='on')
   throw new Error('Verify that the source and destination are different records for the same exact identity.');
 const {data,error}=await admin().rpc('smartscan_stage_catalog_merge',{p_duplicate:input.duplicate,p_canonical:input.canonical,p_rationale:input.reason});
 if(error||!data)throw new Error('Could not stage this pair. Verify the brand and style code agree and the canonical entry is approved.');
 revalidatePath('/admin/catalog');
 redirect('/admin/catalog?merge=staged');
}

async function resolveMerge(form:FormData){
 'use server';
 if(!learningSandbox())throw new Error('Approved alias changes are Sandbox-only.');
 await authorize();
 const proposal=z.uuid().parse(form.get('proposal'));
 const choice=z.enum(['activate','disable']).parse(form.get('mode'));
 if(form.get('verify_draft')!=='on')throw new Error('Confirm that you reviewed the exact identity and this change.');
 const {data,error}=await admin().rpc('smartscan_apply_catalog_alias',{p_proposal:proposal,p_enabled:choice==='activate'});
 if(error||data!==true)throw new Error('Unable to change the alias. Re-check both identities and the saved proposal.');
 redirect('/admin/catalog?merge='+choice);
}

async function CommunityLearning(){
 const client=admin();
 const [learning,photo,vector,merges,aliases]=await Promise.all([
   client.rpc('smartscan_learning_stats'),
   client.from('sneaker_catalog').select('id',{count:'estimated',head:true}).eq('review_status','approved').not('reference_photo_path','is',null),
   client.from('sneaker_catalog').select('id',{count:'estimated',head:true}).eq('review_status','approved').not('image_embedding','is',null),
   client.from('smartscan_catalog_merge_drafts').select('id,duplicate_catalog_id,canonical_catalog_id,rationale').order('created_at',{ascending:false}).limit(10),
   client.from('smartscan_catalog_aliases').select('proposal_id,enabled').eq('enabled',true).limit(40),
 ]);
 const metrics=parseLearningStats(learning.data);
 const names=new Map<string,string>();
 const ids=[...new Set((metrics?.mismatches??[]).flatMap(row=>[row.original_catalog_id,row.selected_catalog_id]))];
 if(ids.length){
  const {data}=await client.from('sneaker_catalog').select('id,brand,model,style_code').in('id',ids);
  for(const row of data??[])names.set(row.id,`${row.brand} ${row.model} (${row.style_code})`);
 }
 const approvalRate=metrics?coverageRatio(metrics.positive,metrics.negative):null;
 return <section className="panel space-y-3" aria-label="Community learning and recognition">
  <h2>Community learning and recognition</h2>
  <p>Approved reference photos: {photo.count??'unavailable'} · Approved visual embeddings: {vector.count??'unavailable'}</p>
  <p className="muted text-xs">Catalog coverage counts may be estimated at higher volumes. Catalog vectors are not customer camera frames.</p>
  {learning.error||!metrics?<p>Community totals are unavailable.</p>:<>
   <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
    <div><dt>Positive feedback</dt><dd>{metrics.positive}</dd></div>
    <div><dt>Negative feedback</dt><dd>{metrics.negative}</dd></div>
    <div><dt>Corrections</dt><dd>{metrics.corrections}</dd></div>
    <div><dt>Reviewed</dt><dd>{metrics.reviewed}</dd></div>
   </dl>
   <p>{approvalRate===null?'No confirmation/rejection sample yet.':`${approvalRate}% positive among confirmation and rejection signals.`} This is feedback, not a measured recognition accuracy rate.</p>
   <h3>Repeated misidentifications</h3>
   {metrics.mismatches.length?<ul className="list-inside list-disc">{metrics.mismatches.map(row=><li key={row.original_catalog_id+row.selected_catalog_id}>
    {names.get(row.original_catalog_id)??'Unknown suggested model'} → {names.get(row.selected_catalog_id)??'Unknown corrected model'}: {row.reports} reports
   </li>)}</ul>:<p>No repeated correction pairs yet.</p>}
  </>}
  <details>
   <summary className="cursor-pointer font-semibold">Stage a duplicate-merge proposal</summary>
   <p className="muted text-sm">Use the catalog IDs below. Only matching brand and normalized style codes with an approved canonical destination are eligible. Staging never merges, overwrites, or deletes either record.</p>
   <form action={stageMerge} className="mt-3 grid gap-2">
    <label>Duplicate catalog ID<input name="duplicate" required maxLength={36}/></label>
    <label>Canonical catalog ID<input name="canonical" required maxLength={36}/></label>
    <label>Identity evidence and rationale<input name="reason" required minLength={12} maxLength={400}/></label>
    <label><input name="same_identity" type="checkbox" required/> I verified both represent the same footwear.</label>
    <button type="submit">Save merge proposal</button>
   </form>
   <p className="muted text-sm mt-2">An approved alias only redirects future identification to the canonical record. Neither original record, image, barcode nor evidence is removed. A separate confirmation can disable the alias.</p>
   {merges.error?<p>Saved merge proposals are unavailable.</p>:merges.data?.length?<ul className="mt-2">{merges.data.map(row=><li key={row.id} className="mt-3"><code>{row.duplicate_catalog_id}</code> → <code>{row.canonical_catalog_id}</code>: {row.rationale}
    <form action={resolveMerge} className="mt-1">
     <input type="hidden" name="proposal" value={row.id}/>
     <label><input type="checkbox" name="verify_draft" required/> I reviewed this exact-identity alias.</label>
     {aliases.data?.some(a=>a.proposal_id===row.id)?<button name="mode" value="disable">Disable alias</button>:<button name="mode" value="activate">Approve lookup alias</button>}
    </form>
   </li>)}</ul>:<p>No merge proposals.</p>}
  </details>
 </section>;
}

async function reviewLibrarySuggestion(form:FormData){
 'use server';
 await authorize();
 if(!footwearLibrarySuggestionsEnabled())throw new Error('Footwear Library suggestions are unavailable.');
 const id=z.uuid().parse(form.get('id'));
 const decision=z.enum(['verified-elsewhere','declined']).parse(form.get('decision'));
 const {error}=await admin().from('footwear_library_suggestions')
  .update({decision,reviewed_at:new Date().toISOString()}).eq('id',id).is('reviewed_at',null);
 if(error)throw new Error('Unable to review this library suggestion.');
 revalidatePath('/admin/catalog');
}

async function LibrarySuggestions(){
 const {data,error}=await admin().from('footwear_library_suggestions')
  .select('id,brand,model,style_code').is('reviewed_at',null).order('created_at').limit(20);
 if(error)return <p role="status">Library suggestions are temporarily unavailable.</p>;
 return <details className="space-y-2">
   <summary className="cursor-pointer">Footwear identity suggestions ({data?.length??0} shown)</summary>
   <p className="muted text-sm">Verify identity, then stage it with the existing catalog editor. Closing a suggestion does not publish or change any product.</p>
   {(data??[]).map(row=><form className="rounded border border-zinc-700 p-2" key={row.id} action={reviewLibrarySuggestion}>
    <input name="id" type="hidden" value={row.id}/>
    <p>{row.brand} {row.model}{row.style_code?' · '+row.style_code:''}</p>
    <button name="decision" value="verified-elsewhere">Mark verified separately</button>{' '}
    <button name="decision" value="declined">Reject</button>
   </form>)}
 </details>;
}

// Existing admin authorization runs before this summary or any search.
async function FootwearLibraryAdmin({query}:{query:string}){
 const client=admin();
 const mode=footwearLibraryCheckoutMode();
 const [{data,error},{data:audit,error:auditError},{data:listingReview,error:listingReviewError}]=await Promise.all([
   client.rpc('footwear_library_brands',{p_checkout_mode:mode}),
   client.rpc('footwear_library_inventory_audit',{p_checkout_mode:mode}),
   client.rpc('footwear_library_listing_review',{p_limit:20}),
 ]);
 const discrepancies=Array.isArray(audit)?audit[0]:null;
 const rows=Array.isArray(data)?data as {brand:string;available_quantity:number}[]:[];
 const available=rows.reduce((sum,row)=>sum+(Number.isSafeInteger(Number(row.available_quantity))?Number(row.available_quantity):0),0);
 return <section id="footwear-library-admin" className="panel space-y-3" aria-labelledby="footwear-library-admin-title">
   <div className="flex flex-wrap items-center gap-3"><h2 id="footwear-library-admin-title">Footwear Library™ Management</h2><Link href={footwearLibraryPath} className="underline">Open public library</Link></div>
   <form action="/admin/catalog#footwear-library-admin" className="flex flex-wrap items-end gap-2">
     <label className="min-w-0">Search catalog records<input name="q" type="search" maxLength={64} defaultValue={query} placeholder="Brand, model, colorway or SKU"/></label>
     <button type="submit">Search</button>{query&&<Link href="/admin/catalog#footwear-library-admin" className="underline">Clear</Link>}
   </form>
   <p className="muted text-sm">Inventory reflects eligible fixed-price listings, not scans or identity corrections.</p>
   {error?<p role="status">Inventory totals are temporarily unavailable.</p>:
    <details className="space-y-2"><summary className="cursor-pointer">{available.toLocaleString('en-US')} purchasable pairs across {rows.filter(row=>Number(row.available_quantity)>0).length} brands</summary>
      <ul className="space-y-1">{rows.filter(row=>Number(row.available_quantity)>0).map(row=><li key={row.brand} className="flex flex-wrap justify-between gap-2">
        <Link href={footwearLibraryPath+'?brand='+encodeURIComponent(row.brand)+'&stock=1'} className="underline">{row.brand}</Link>
        <span>{Number(row.available_quantity).toLocaleString('en-US')}</span>
      </li>)}</ul>
    </details>}
   {auditError?<p role="status">Inventory reconciliation is temporarily unavailable.</p>:discrepancies&&<details className="space-y-1">
    <summary className="cursor-pointer">Inventory reconciliation</summary>
    <p>{Number(discrepancies.matched_purchasable_rows)} matched purchasable listings out of {Number(discrepancies.candidate_rows)} fixed-price candidates.</p>
    <p>Missing style code: {Number(discrepancies.missing_sku_rows)} · Unmatched: {Number(discrepancies.unmatched_sku_rows)} · Ambiguous: {Number(discrepancies.ambiguous_sku_rows)}</p>
   </details>}
   {listingReviewError?<p role="status">Listing review candidates are temporarily unavailable.</p>:<details className="space-y-2">
    <summary className="cursor-pointer">Unmatched listing identities ({listingReview?.length??0} shown)</summary>
    <p className="muted text-sm">This queue follows active listings. Verify the exact style independently before staging it. Missing or ambiguous codes never add stock to a library card.</p>
    <ul className="space-y-1">{(listingReview??[]).map((row:{brand:string;model:string;style_code:string|null;reason:string;listing_count:number})=><li key={JSON.stringify([row.brand,row.model,row.style_code])}>{row.brand} {row.model} · {row.style_code??'No style code'} · {row.reason.replaceAll('_',' ')} · {row.listing_count} listing(s)</li>)}</ul>
   </details>}
   {footwearLibrarySuggestionsEnabled()&&<LibrarySuggestions/>}
 </section>;
}

// G2 read-only seed queue, behind SMARTSCAN_CATALOG_SEEDING=enabled (default
// off). Permission verification comes first: a DropWatch photo may seed the
// catalog only when an admin attests its permission covers catalog display
// AND derived embedding (DropWatch display rights alone do not). This queue
// performs no writes; the seed write action stays disabled until the
// provenance release candidate is applied and attestations are recorded.
async function DropWatchSeedQueue(){
 const client=admin();
 const [{data:releases,error:releaseError},{data:catalog,error:catalogError}]=await Promise.all([
  client.from('releases').select('id,brand,style_code_sku,published,image_path,image_url,stockx_image_url')
   .eq('published',true).order('release_date',{ascending:false}).limit(100),
  client.from('sneaker_catalog').select('id,brand,style_code,review_status,verified_by_admin,reference_photo_path,embedding_model').limit(500),
 ]);
 if(releaseError||catalogError)return <section className="panel"><h2>DropWatch seed queue</h2><p role="status">Seed candidates are temporarily unavailable.</p></section>;
 const {eligible,held}=selectSeedCandidates({releases:releases??[],catalog:catalog??[]});
 const byReason=new Map<string,number>();
 for(const item of held)byReason.set(item.reason,(byReason.get(item.reason)??0)+1);
 return <section className="panel space-y-2" aria-label="DropWatch seed queue">
  <h2>DropWatch seed queue (read-only)</h2>
  <p className="muted text-sm">Only admin-uploaded DropWatch photos can seed SmartScan. Before any photo enters the appearance index, verify its permission covers catalog display and derived embedding, and record the rights basis and attribution. External StockX/RSS/SneakerDB photos are excluded, ambiguous matches are held, and approved or locked catalog records are never overwritten. Seeded identities stay pending until explicit approval.</p>
  <p>{eligible.length} attested candidate(s) ready · {held.length} held</p>
  {held.length>0&&<ul className="list-inside list-disc text-sm">{[...byReason.entries()].map(([reason,count])=><li key={reason}>{reason.replaceAll('_',' ')}: {count}</li>)}</ul>}
 </section>;
}
export default async function Catalog({searchParams}:{searchParams:Promise<{page?:string;staged?:string;merge?:string;inspect?:string;q?:string;upc?:string;angle?:string;crowd?:string}>}){
 await authorize();
 const params=await searchParams;
 const page=Math.max(1,Math.min(Math.floor(Number.MAX_SAFE_INTEGER/25),Number.parseInt(params.page??'1',10)||1));
 const {data:capacity}=await admin().rpc(learningSandbox()?'smartscan_sandbox_capacity':'smartscan_capacity');
 const library=footwearLibraryEnabled();
 const q=(library||smartScanApprovedReferencesEnabled())?(params.q??'').slice(0,64).replace(/[^\p{L}\p{N} -]/gu,' ').trim():'';
 const pageHref=(target:number)=>'?'+new URLSearchParams({page:String(target),...(q?{q}:{})});
 let records=admin().from('sneaker_catalog').select('id,brand,model,colorway,style_code,description,review_status,verified_by_admin,embedding_model,retail_price_cents,reference_photo_path');
 if(q)records=records.or(['brand','model','colorway','style_code'].map(field=>field+'.ilike.*'+q+'*').join(','));
 const {data,error}=await records.order('review_status',{ascending:false}).order('id').range((page-1)*25,page*25-1);
 if(error)throw new Error('Catalog unavailable');
 const inspected=z.uuid().safeParse(params.inspect);
 const inspectedRow=inspected.success&&data.some(row=>row.id===inspected.data)
  ?await admin().from('sneaker_catalog').select('image_embedding').eq('id',inspected.data).maybeSingle():null;
 const vector=catalogVector(inspectedRow?.data?.image_embedding);
 const usage=capacity as {database_bytes:number;storage_bytes:number;total:number;approved:number;pending:number}|null;
 const meters=usage?[{label:'Database',used:Number(usage.database_bytes),limit:500000000},{label:'File storage',used:Number(usage.storage_bytes),limit:1000000000}]:[];
 return <main className="mx-auto max-w-5xl space-y-4"><Link href="/admin">← Back to Admin</Link><h1>SoldKicks SmartScan™ Catalog</h1><p>Scan. Identify. Discover.</p><p>Review product identity before approval. Similarity vectors are suggestions, not proof of authenticity.</p>{library&&<FootwearLibraryAdmin query={q}/>}<section className="panel space-y-2"><h2>Catalog memory &amp; capacity</h2>{usage?<><p>{usage.total} sneakers · {usage.approved} approved · {usage.pending} pending</p>{meters.map(m=>{const percent=m.used/m.limit*100;return <div key={m.label}><p>{m.label}: {(m.used/1000000).toFixed(1)} MB / {m.limit/1000000} MB ({percent.toFixed(1)}%)</p><progress className="w-full" max={100} value={Math.min(100,percent)}/>{percent>=70&&<p role="alert" className="text-amber-300">{percent>=95?'Critical':percent>=85?'High':'Warning'}: review storage usage before adding more data.</p>}</div>;})}<p className="muted text-xs">Estimated project usage against free-tier targets; provider billing dashboard is authoritative.</p></>:<p>Capacity data unavailable.</p>}</section><nav className="flex flex-wrap gap-3" aria-label="Catalog pages">{page>1&&<Link href={pageHref(page-1)}>Previous</Link>}<span>Page {page}</span>{data.length===25&&<Link href={pageHref(page+1)}>Next</Link>}</nav>{smartScanSeedingEnabled()&&<DropWatchSeedQueue/>}{learningSandbox()&&<CommunityLearning/>}<CrowdCatalogQueue notice={params.crowd}/><PublicCandidates/>{params.merge==='staged'&&<p role="status">Merge proposal staged. Both catalog records remain intact.</p>}{params.staged==='1'&&<p role="status">Verified SKU staged for review. It is not public yet.</p>}<StageCatalogReference/>{smartScanApprovedReferencesEnabled()&&params.angle&&Object.hasOwn(angleMessages,params.angle)&&<p id="angle-result" role="status">{angleMessages[params.angle]}</p>}{learningSandbox()&&params.upc&&Object.hasOwn(upcMessages,params.upc)&&<p id="upc-result" role="status">{upcMessages[params.upc]}</p>}{data.map(row=><Fragment key={row.id}><form action={mutate} className="panel grid gap-3"><input type="hidden" name="id" value={row.id}/><strong>{row.review_status}{row.verified_by_admin?' · Locked (admin-verified)':''} · {row.embedding_model?'Visual reference':'No visual reference'}</strong>{['brand','model','colorway','style_code','description'].map(key=><label key={key}>{key.replaceAll('_',' ')}<input name={key} defaultValue={String(row[key as keyof typeof row]??'')} required={['brand','model','style_code'].includes(key)} maxLength={key==='description'?1800:key==='colorway'?150:key==='model'?100:64}/></label>)}<label>Original U.S. retail (USD)<input name="retail_price" type="number" min=".01" max="10000" step=".01" defaultValue={row.retail_price_cents==null?'':row.retail_price_cents/100}/></label><CatalogReferenceInput/><label><input type="checkbox" name="photo_rights"/> I have permission to display this image as a catalog reference.</label><label><input type="checkbox" name="dropwatch_photo_rights"/> I own this exact-style photo or have permission to publish it on SoldKicks DropWatch™, including any required attribution.</label><p className="muted text-xs">The option applies only to this upload. Use a photo cleared for display without a separate credit, or use the dedicated DropWatch release review for a source that needs credit. Approve the catalog identity to use the photo publicly.</p>{safeReferencePath(row.reference_photo_path)&&<figure className="space-y-1"><Image unoptimized width={216} height={152} className="rounded border border-zinc-700 object-contain" alt={`${row.brand} ${row.model} catalog reference`} src={footwearLibraryReferenceUrl(row.reference_photo_path,process.env.NEXT_PUBLIC_SUPABASE_URL)??admin().storage.from('sneaker-photos').getPublicUrl(row.reference_photo_path).data.publicUrl}/><figcaption>{row.review_status==='approved'?'Approved reference':'Reference awaiting approval'}</figcaption><p className="text-xs"><ReferencePhotoCredit path={row.reference_photo_path}/></p></figure>}<p className="break-all text-xs">Catalog ID: <code>{row.id}</code></p>{row.embedding_model&&<div>
   <p>Visual embedding model: <code>{row.embedding_model}</code></p>
   {params.inspect===row.id?(vector?<details><summary>Stored reference vector ({vector.length} dimensions)</summary><code className="break-all text-xs">{JSON.stringify(vector)}</code></details>:<p>No readable reference vector.</p>):<Link href={pageHref(page)+'&inspect='+row.id}>Inspect reference vector</Link>}
  </div>}{row.verified_by_admin&&<fieldset className="grid gap-2 rounded border border-amber-700 p-3"><legend>Locked entry</legend><label><input type="checkbox" name="unlock_verified"/> Unlock this admin-verified entry for this change</label><label>Unlock reason (required, at least 12 characters)<input name="unlock_reason" maxLength={400}/></label><p className="muted text-xs">Changing brand, model, colorway, or style code clears the lock and returns the entry to pending review.</p></fieldset>}{(row.verified_by_admin||row.review_status==='approved')&&<label>Type the style code ({row.style_code}) to permanently delete<input name="confirm_style_code" maxLength={64} autoComplete="off"/></label>}<div className="flex flex-wrap gap-2"><button name="action" value="save">Save edits</button><button className="primary" name="action" value="approve">Approve</button><button name="action" value="reject">Reject</button>{!learningSandbox()&&<button name="action" value="delete">Delete permanently</button>}</div></form>{smartScanApprovedReferencesEnabled()&&row.review_status==='approved'&&<ApprovedAngleForm id={row.id} style={row.style_code}/>}{learningSandbox()&&row.review_status==='approved'&&<ReviewedUpcForm id={row.id} style={row.style_code}/>}</Fragment>)}</main>;
}
