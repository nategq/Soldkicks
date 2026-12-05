import {admin,viewer} from '@/lib/server';
import {revalidatePath} from 'next/cache';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import {z} from 'zod';
import CatalogReferenceInput from '@/components/CatalogReferenceInput';
import {normalizeScanVector} from '@/lib/public-smartscan';
import {verifiedProductUrl} from '@/lib/smartscan-manufacturer.mjs';
export const dynamic='force-dynamic';
async function authorize(){
 const user=await viewer();
 const allowed=process.env.ADMIN_EMAIL?.trim().toLowerCase();
 if(!allowed||!user?.email_confirmed_at||user.email?.toLowerCase()!==allowed)redirect('/admin');
}
async function mutate(form:FormData){
 'use server';
 await authorize();
 const id=z.uuid().parse(form.get('id'));
 const action=z.enum(['save','approve','delete','reject']).parse(form.get('action'));
 const client=admin();
 if(action==='delete'){
  const {error}=await client.from('sneaker_catalog').delete().eq('id',id);
  if(error)throw new Error('Catalog deletion failed');
 }else{
  const fields=z.object({brand:z.string().trim().min(1).max(64),model:z.string().trim().min(1).max(100),colorway:z.string().trim().max(150),style_code:z.string().trim().min(1).max(64),description:z.string().trim().max(1800)}).parse(Object.fromEntries(['brand','model','colorway','style_code','description'].map(k=>[k,form.get(k)])));
  const {data:previous,error:readError}=await client.from('sneaker_catalog').select('brand,model,colorway,style_code').eq('id',id).single();
  if(readError)throw new Error('Catalog entry unavailable');
  const photo=form.get('reference_photo');
  let referencePhotoPath:string|undefined;
  let referenceVector:number[]|null=null;
  if(photo instanceof File&&photo.size>0){
    const ext:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
    if(!ext[photo.type]||photo.size>750000||form.get('photo_rights')!=='on')throw new Error('Upload an authorized JPG, PNG or WebP under 750 KB.');
    const bytes=new Uint8Array(await photo.arrayBuffer());
    const valid=photo.type==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:photo.type==='image/png'?bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71:String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
    if(!valid)throw new Error('Invalid reference image.');
    const raw=form.get('reference_vector');
    if(typeof raw==='string'&&raw&&raw.length<=16_000){
      try{
        const vector=z.array(z.number().finite()).length(512).parse(JSON.parse(raw));
        referenceVector=normalizeScanVector(vector);
      }catch{throw new Error('The visual reference is invalid. Re-select the photo.');}
    }
    referencePhotoPath='catalog/'+crypto.randomUUID()+'.'+ext[photo.type];
    const {error}=await client.storage.from('sneaker-photos').upload(referencePhotoPath,bytes,{contentType:photo.type,upsert:false});
    if(error)throw new Error('Reference photo upload failed');
  }
  const retail=String(form.get('retail_price')??'').trim();
  const retailPrice=retail?z.coerce.number().positive().max(10000).parse(retail):null;
  const changed=previous.brand!==fields.brand||previous.model!==fields.model||previous.colorway!==fields.colorway||previous.style_code!==fields.style_code;
  const {error}=await client.from('sneaker_catalog').update({...fields,retail_price_cents:retailPrice===null?null:Math.round(retailPrice*100),...(referencePhotoPath?{reference_photo_path:referencePhotoPath}:changed?{reference_photo_path:null}:{}),...(referencePhotoPath||changed?{image_embedding:referenceVector?JSON.stringify(referenceVector):null,embedding_model:referenceVector?'openai/clip-vit-base-patch32':null}:{}),...(action==='approve'?{review_status:'approved'}:action==='reject'?{review_status:'rejected'}:changed?{review_status:'pending'}:{})}).eq('id',id);
  if(error)throw new Error('Catalog update failed');
 }
 revalidatePath('/admin/catalog');
}
async function reviewPublicCandidate(form:FormData){
 'use server';
 await authorize();
 const id=z.uuid().parse(form.get('scan_id'));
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
 await authorize();
 const row=z.object({
   brand:z.string().trim().min(1).max(64),model:z.string().trim().min(1).max(100),
   colorway:z.string().trim().max(150),style_code:z.string().trim().toUpperCase().regex(/^(?=[A-Z0-9-]*[0-9])[A-Z0-9]{3,19}(?:-[A-Z0-9]{2,8})?$/),
   source:z.url().max(440),
 }).parse(Object.fromEntries(['brand','model','colorway','style_code','source'].map(key=>[key,form.get(key)])));
 const source=verifiedProductUrl(row.brand,row.source,row.style_code);
 if(!source||form.get('identity_verified')!=='on')
   throw new Error('Use a supported manufacturer product page and verify the exact model and SKU before staging.');
 const result=await admin().from('sneaker_catalog').insert({brand:row.brand,model:row.model,colorway:row.colorway||null,
   style_code:row.style_code,description:'Product identity: '+source,review_status:'pending'});
 if(result.error?.code==='23505')throw new Error('That SKU already has a catalog entry. Review the existing entry instead.');
 if(result.error)throw new Error('Catalog entry could not be staged.');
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
   <div className="mt-2 flex flex-wrap gap-2">
     <button type="submit" name="review" value="dismiss">Mark reviewed</button>
     {row.proposed_size_tag&&row.selected_catalog_id&&<button type="submit" name="review" value="approve-size">Approve size tag for selected model</button>}
   </div>
  </form>)}
 </section>;
}
export default async function Catalog({searchParams}:{searchParams:Promise<{page?:string;staged?:string}>}){
 await authorize();
 const params=await searchParams;
 const page=Math.max(1,Math.min(100000,Number.parseInt(params.page??'1',10)||1));
 const {data:capacity}=await admin().rpc('smartscan_capacity');
 const {data,error}=await admin().from('sneaker_catalog').select('id,brand,model,colorway,style_code,description,review_status,embedding_model,retail_price_cents,reference_photo_path').order('review_status',{ascending:false}).order('id').range((page-1)*25,page*25-1);
 if(error)throw new Error('Catalog unavailable');
 const usage=capacity as {database_bytes:number;storage_bytes:number;total:number;approved:number;pending:number}|null;
 const meters=usage?[{label:'Database',used:Number(usage.database_bytes),limit:500000000},{label:'File storage',used:Number(usage.storage_bytes),limit:1000000000}]:[];
 return <main className="mx-auto max-w-5xl space-y-4"><Link href="/admin">← Back to Admin</Link><h1>SmartScan™ Catalog</h1><p>Review product identity before approval. Similarity vectors are suggestions, not proof of authenticity.</p><section className="panel space-y-2"><h2>Catalog memory &amp; capacity</h2>{usage?<><p>{usage.total} sneakers · {usage.approved} approved · {usage.pending} pending</p>{meters.map(m=>{const percent=m.used/m.limit*100;return <div key={m.label}><p>{m.label}: {(m.used/1000000).toFixed(1)} MB / {m.limit/1000000} MB ({percent.toFixed(1)}%)</p><progress className="w-full" max={100} value={Math.min(100,percent)}/>{percent>=70&&<p role="alert" className="text-amber-300">{percent>=95?'Critical':percent>=85?'High':'Warning'}: review storage usage before adding more data.</p>}</div>;})}<p className="muted text-xs">Estimated project usage against free-tier targets; provider billing dashboard is authoritative.</p></>:<p>Capacity data unavailable.</p>}</section><nav className="flex flex-wrap gap-3" aria-label="Catalog pages">{page>1&&<Link href={'?page='+(page-1)}>Previous</Link>}<span>Page {page}</span>{data.length===25&&<Link href={'?page='+(page+1)}>Next</Link>}</nav><PublicCandidates/>{params.staged==='1'&&<p role="status">Verified SKU staged for review. It is not public yet.</p>}<StageCatalogReference/>{data.map(row=><form key={row.id} action={mutate} className="panel grid gap-3"><input type="hidden" name="id" value={row.id}/><strong>{row.review_status} · {row.embedding_model?'Visual reference':'No visual reference'}</strong>{['brand','model','colorway','style_code','description'].map(key=><label key={key}>{key.replaceAll('_',' ')}<input name={key} defaultValue={String(row[key as keyof typeof row]??'')} required={['brand','model','style_code'].includes(key)} maxLength={key==='description'?1800:key==='colorway'?150:key==='model'?100:64}/></label>)}<label>Suggested retail (USD)<input name="retail_price" type="number" min=".01" max="10000" step=".01" defaultValue={row.retail_price_cents==null?'':row.retail_price_cents/100}/></label><CatalogReferenceInput/><label><input type="checkbox" name="photo_rights"/> I have permission to display and reuse this photo in marketplace listings.</label>{row.reference_photo_path&&<p>Reference photo attached</p>}<div className="flex flex-wrap gap-2"><button name="action" value="save">Save edits</button><button className="primary" name="action" value="approve">Approve</button><button name="action" value="reject">Reject</button><button name="action" value="delete">Delete permanently</button></div></form>)}</main>;
}
