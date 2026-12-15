import {revalidatePath} from 'next/cache';
import {redirect} from 'next/navigation';
import {z} from 'zod';
import {admin,viewer} from '@/lib/server';
import {smartScanApprovedReferencesEnabled} from '@/lib/smartscan-reference-scope';
import {hasSoldKicksAdminAccess} from '@/lib/soldkicks-admin-access.mjs';

const row=z.object({submission_id:z.uuid(),brand:z.string(),model:z.string(),colorway:z.string().nullable(),sku:z.string().nullable(),approvals:z.number().int()});
const messages:Record<string,string>={
  locked:'The catalog identity was approved and locked.',
  conflict:'That SKU conflicts with a verified identity. Nothing was overwritten.',
  invalid:'This submission no longer has valid review evidence.',
  unavailable:'Could not save the catalog approval. Try again.',
};
async function lockSubmission(form:FormData){
  'use server';
  const user=await viewer();
  if(!user||!hasSoldKicksAdminAccess(user)||!smartScanApprovedReferencesEnabled())redirect('/admin');
  const check=z.uuid().safeParse(form.get('id'));
  if(!check.success||form.get('identity_verified')!=='on')redirect('/admin/catalog?crowd=invalid#crowd-queue');
  const {data,error}=await admin().rpc('smartscan_crowd_admin_lock',{
    p_admin:user.id,p_submission:check.data,p_brand:null,p_model:null,p_colorway:null,p_sku:null,p_embedding:null,
  });
  const state=!error&&typeof data?.state==='string'&&Object.hasOwn(messages,data.state)?data.state:'unavailable';
  revalidatePath('/admin/catalog');
  redirect('/admin/catalog?crowd='+state+'#crowd-queue');
}
export default async function CrowdCatalogQueue({notice}:{notice?:string}){
  if(!smartScanApprovedReferencesEnabled())return null;
  const actor=await viewer();
  if(!actor||!hasSoldKicksAdminAccess(actor))return null;
  const query=await admin().rpc('smartscan_pending_crowd_queue',{p_limit:25});
  const result=z.array(row).safeParse(query.data);
  return <section id="crowd-queue" className="panel space-y-3">
    <h2>Community catalog approvals</h2>
    {notice&&Object.hasOwn(messages,notice)&&<p role="status">{messages[notice]}</p>}
    {!result.success?<p>Community review queue is unavailable.</p>:result.data.length===0?<p>No pending catalog suggestions.</p>:
      result.data.map(item=><form action={lockSubmission} key={item.submission_id} className="grid gap-2 rounded-lg border border-zinc-700 p-3">
        <input type="hidden" name="id" value={item.submission_id}/>
        <strong>{item.brand} · {item.model}{item.colorway?' · '+item.colorway:''}</strong>
        <p>{item.sku??'No printed SKU'} · {item.approvals} of 50 verified approvals</p>
        <p className="text-sm">The submitted frame passed the shoe and sharpness checks; the photo was not retained. Verify the exact identity against a trusted catalog or label before locking.</p>
        <label><input type="checkbox" name="identity_verified" required/> I verified this identity.</label>
        <button className="primary min-h-11 justify-self-start" type="submit">Admin Approve &amp; Lock</button>
      </form>)}
  </section>;
}
