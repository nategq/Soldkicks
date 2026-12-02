import {admin,viewer} from '@/lib/server';
import {revalidatePath} from 'next/cache';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import {z} from 'zod';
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
  const changed=previous.brand!==fields.brand||previous.model!==fields.model||previous.colorway!==fields.colorway||previous.style_code!==fields.style_code;
  const {error}=await client.from('sneaker_catalog').update({...fields,...(changed?{image_embedding:null,embedding_model:null}:{}),...(action==='approve'?{review_status:'approved'}:action==='reject'?{review_status:'rejected'}:changed?{review_status:'pending'}:{})}).eq('id',id);
  if(error)throw new Error('Catalog update failed');
 }
 revalidatePath('/admin/catalog');
}
export default async function Catalog(){
 await authorize();
 const {data,error}=await admin().from('sneaker_catalog').select('id,brand,model,colorway,style_code,description,review_status,embedding_model').order('review_status',{ascending:false}).limit(200);
 if(error)throw new Error('Catalog unavailable');
 return <main className="mx-auto max-w-5xl space-y-4"><Link href="/admin">← Back to Admin</Link><h1>SmartScan™ Catalog</h1><p>Review product identity before approval. Similarity vectors are suggestions, not proof of authenticity.</p>{data.map(row=><form key={row.id} action={mutate} className="panel grid gap-3"><input type="hidden" name="id" value={row.id}/><strong>{row.review_status} · {row.embedding_model?'Visual reference':'No visual reference'}</strong>{['brand','model','colorway','style_code','description'].map(key=><label key={key}>{key.replaceAll('_',' ')}<input name={key} defaultValue={String(row[key as keyof typeof row]??'')} required={['brand','model','style_code'].includes(key)} maxLength={key==='description'?1800:key==='colorway'?150:key==='model'?100:64}/></label>)}<div className="flex flex-wrap gap-2"><button name="action" value="save">Save edits</button><button className="primary" name="action" value="approve">Approve</button><button name="action" value="reject">Reject</button><button name="action" value="delete">Delete permanently</button></div></form>)}</main>;
}
