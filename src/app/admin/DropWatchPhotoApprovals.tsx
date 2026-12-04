import Image from 'next/image';
import Link from 'next/link';
import {admin} from '@/lib/server';
import {isStockXImageUrl} from '@/lib/dropwatch-stockx-client';
import {isDropwatchRssPhotoUrl} from '@/lib/dropwatch-rss-photos';
import {stockXPhotosLicensed} from '@/lib/dropwatch-photo-rights';

type Candidate={target_id:string;brand:string;model_name:string;style_code_sku:string;release_date:string;kind:'stockx'|'rss';publisher:string;photo_url:string};
const action='/api/admin/dropwatch/photo-approvals';
const formatDate=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});

export default async function DropWatchPhotoApprovals({result,count}:{result?:string;count?:string}){
  const client=admin();
  const [{data,error},{data:slots,error:slotError}]=await Promise.all([
    client.rpc('dropwatch_dashboard_photo_queue').abortSignal(AbortSignal.timeout(4000)),
    client.rpc('dropwatch_current_month_slots').abortSignal(AbortSignal.timeout(4000)),
  ]);
  const position=new Map(((slots??[]) as {target_id:string;slot_number:number}[]).map(row=>[row.target_id,row.slot_number]));
  const licensed=stockXPhotosLicensed();
  const readyToPublish=(row:Candidate)=>row.kind!=='stockx'||licensed;
  const candidates=((data??[]) as Candidate[]).filter(row=>{
    const slot=position.get(row.target_id)??0;
    return slot>=26&&slot<=30&&(row.kind==='stockx'
      ?isStockXImageUrl(row.photo_url):row.kind==='rss'&&isDropwatchRssPhotoUrl(row.photo_url));
  });
  // Keep one photo per release: use enabled studio photos first, then RSS.
  const byRelease=new Map<string,Candidate>();
  for(const candidate of candidates){
    const existing=byRelease.get(candidate.target_id);
    if(!existing||(readyToPublish(candidate)&&(!readyToPublish(existing)||candidate.kind==='stockx'))){
      byRelease.set(candidate.target_id,candidate);
    }
  }
  const queue=[...byRelease.values()].sort((a,b)=>(position.get(a.target_id)??0)-(position.get(b.target_id)??0));
  const ready=queue.filter(readyToPublish);
  const selection=ready.map(({target_id,kind,photo_url})=>({target_id,kind,photo_url}));
  const successful=result==='published'&&typeof count==='string'&&/^[1-9]\d{0,2}$/.test(count);
  return <section id="dropwatch-photo-approvals" aria-labelledby="dropwatch-photo-approvals-heading"
    className="panel scroll-mt-36 space-y-3 border-[#006BB6]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="dropwatch-photo-approvals-heading">DropWatch Photo Approvals</h2>
      <span className="text-sm font-semibold text-[#ffac63]">{queue.length} waiting</span>
    </div>
    {successful&&<p role="status">{count} photo{count==='1'?'':'s'} approved. Upcoming drops can show on the homepage; all published releases can show in their brand calendars.</p>}
    {result==='stale'&&<p role="alert">Nothing was published. The list changed; review the current photos and try again.</p>}
    {result==='invalid'&&<p role="alert">Confirm your permission to publish the selected photos, then try again.</p>}
    {result==='error'&&<p role="alert">Photo approval couldn’t be completed. Try again.</p>}
    {(error||slotError)?<p role="alert">The photo queue is temporarily unavailable.</p>:queue.length===0?<p className="muted text-sm">No saved photos are waiting for approval in slots 26–30 this month.</p>:<>
      <p className="muted text-sm">Only this month’s slots 26–30 need review. Check the shoe and colorway before publishing. Visitors won’t need to sign in.</p>
      {ready.length>0&&<form action={action} method="post" className="grid justify-items-start gap-3">
        <input type="hidden" name="bulk" value={JSON.stringify(selection)}/>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="permission" className="w-auto shrink-0" required/>
          I’ve reviewed all {ready.length} selected photos and have permission from their rights holders to publish them.
        </label>
        <button type="submit" className="primary">{ready.length===1?'Publish 1 Saved Photo':`Publish All ${ready.length}`}</button>
      </form>}
      {!licensed&&queue.some(row=>row.kind==='stockx')&&<p className="text-sm" role="status">StockX photos are not enabled for public display on this deployment.</p>}
      <ul className="divide-y divide-zinc-700">
        {queue.map(row=><li key={row.target_id+'-'+row.kind} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-20 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-700">
              <Image unoptimized loading="lazy" width={96} height={80} className="h-full w-full object-contain"
                src={`/api/admin/dropwatch/photo-preview?id=${encodeURIComponent(row.target_id)}&kind=${row.kind}`}
                alt={`${row.brand} ${row.model_name} preview`}/>
            </div>
            <div className="min-w-0">
              <p className="muted text-xs">{row.brand} · Slot {position.get(row.target_id)}</p>
              <p className="font-semibold">{row.model_name}</p>
              <p className="muted text-sm"><time dateTime={row.release_date}>{formatDate.format(new Date(row.release_date+'T12:00:00Z'))}</time> · {row.style_code_sku}</p>
              <p className="muted text-xs">{row.publisher}</p>
            </div>
          </div>
          <form action={action} method="post" className="flex flex-wrap items-center gap-2 text-sm">
            <input type="hidden" name="single" value={JSON.stringify({target_id:row.target_id,kind:row.kind,photo_url:row.photo_url})}/>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="permission" className="w-auto" required disabled={row.kind==='stockx'&&!licensed}/>
              I have permission
            </label>
            <button type="submit" disabled={row.kind==='stockx'&&!licensed}>Approve &amp; Publish</button>
          </form>
        </li>)}
      </ul>
    </>}
    <Link href="/admin/dropwatch" className="text-sm underline underline-offset-4">Manage DropWatch releases</Link>
  </section>;
}
