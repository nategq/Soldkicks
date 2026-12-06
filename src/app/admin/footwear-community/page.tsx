import Link from 'next/link';
import {revalidatePath} from 'next/cache';
import {notFound} from 'next/navigation';
import {z} from 'zod';
import {isCommunityAdministrator} from '@/lib/community-server';
import {footwearCommunityEnabled} from '@/lib/footwear-community-environment';
import {admin,viewer} from '@/lib/server';

export const dynamic='force-dynamic';
export const metadata={title:'Footwear feedback moderation',robots:{index:false,follow:false}};

async function authorize(){
  if(!footwearCommunityEnabled()||!process.env.SUPABASE_SERVICE_ROLE_KEY)notFound();
  const user=await viewer();
  if(!user||!isCommunityAdministrator(user))notFound();
}
async function moderate(form:FormData){
  'use server';
  await authorize();
  const parsed=z.object({id:z.uuid(),revision:z.coerce.number().int().positive(),decision:z.enum(['approved','rejected'])})
    .parse({id:form.get('id'),revision:form.get('revision'),decision:form.get('decision')});
  const {data,error}=await admin().rpc('footwear_community_moderate',{
    p_id:parsed.id,p_revision:parsed.revision,p_decision:parsed.decision,
  });
  if(error||data!==true)throw new Error('This note changed before review. Reload the queue.');
  revalidatePath('/admin/footwear-community');
}
type Review={id:string;subject_kind:'release'|'catalog';subject_id:string;note:string;note_status:'pending'|'approved';note_revision:number};
export default async function FootwearFeedbackModeration(){
  await authorize();
  const {data,error}=await admin().rpc('footwear_community_review_queue');
  const rows=(data??[]) as Review[];
  return <section className="max-w-3xl space-y-4">
    <Link href="/admin" className="underline">← Admin Dashboard</Link>
    <h1>Footwear fit notes</h1>
    <p className="muted">Approve specific sizing advice only. Reject private details, promotions, or off-topic material. Notes appear without an author name.</p>
    {error?<p role="status">The review queue is temporarily unavailable.</p>:!rows.length?<p>No notes to review.</p>:
      <ul className="space-y-3">{rows.map(row=><li key={row.id} className="panel space-y-2">
        <p className="text-sm">{row.note_status==='pending'?'Awaiting review':'Published'} · <Link className="underline" href={(row.subject_kind==='release'?'/releases/':'/footwear-library/')+row.subject_id}>View product</Link></p>
        <p className="break-words">{row.note}</p>
        <form action={moderate} className="flex flex-wrap gap-2">
          <input type="hidden" name="id" value={row.id}/><input type="hidden" name="revision" value={row.note_revision}/>
          {row.note_status==='pending'&&<button name="decision" value="approved" className="button min-h-11">Approve</button>}
          <button name="decision" value="rejected" className="button min-h-11">{row.note_status==='approved'?'Hide note':'Reject'}</button>
        </form>
      </li>)}</ul>}
  </section>;
}
