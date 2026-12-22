import Link from 'next/link';
import {admin} from '@/lib/server';
import {easternCalendarDay} from '@/lib/dropwatch-calendar';
import {rapidApiCredentialVerified} from '@/lib/dropwatch-photo-rights';
import {STOCKX_MAX_REQUESTS,stockXFreeHardCapVerified,stockXRequestBudget} from '@/lib/dropwatch-stockx-sync';

const notes:Record<string,string>={
  updated:'Sync complete. Checked for new release photo candidates.',
  'no-target':'Sync complete. No eligible upcoming SKU, or the StockX allowance is on hold.',
  off:'RSS checked. StockX remains paused until the key and free allowance are verified.',
  error:'The sync did not finish. Check the saved releases and try again later.',
};
export default async function DropWatchAdminSync({result,returnTab='releases'}:{result?:string;returnTab?:'approvals'|'releases'}){
  const today=easternCalendarDay(new Date());
  const lower=new Date(Date.parse(today+'T00:00:00Z')-30*86400000).toISOString().slice(0,10);
  const {count,error}=await admin().from('dropwatch_stockx_requests').select('request_day',{count:'exact',head:true})
    .gte('request_day',lower).lte('request_day',today).abortSignal(AbortSignal.timeout(3000));
  const budget=stockXRequestBudget();
  const stockXReady=Boolean(process.env.RAPIDAPI_KEY&&rapidApiCredentialVerified()&&stockXFreeHardCapVerified()&&budget);
  const note=result&&Object.hasOwn(notes,result)?notes[result]:null;
  return <section aria-labelledby="dropwatch-sync-heading" className="panel space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="dropwatch-sync-heading">DropWatch Sync</h2>
      <span className="text-sm font-bold text-[#ffac63]">{error?'Request count unavailable':String(count??0)+' / '+(budget??STOCKX_MAX_REQUESTS)+' requests used'}</span>
    </div>
    <p className="muted text-sm">Rolling 31-day StockX cap for upcoming releases only. The sync window starts today and looks 60 days ahead. RSS is checked separately.</p>
    {!stockXReady&&<p className="muted text-sm">StockX is paused until the API key and free allowance are verified.</p>}
    {note&&<p role={result==='error'?'alert':'status'}>{note}</p>}
    <div className="flex flex-wrap items-center gap-3">
      <form action="/api/admin/dropwatch/sync" method="post">
        <input type="hidden" name="return_tab" value={returnTab}/>
        <button type="submit" className="primary">Sync Now</button>
      </form>
      <Link href="/admin/dropwatch" className="text-sm underline underline-offset-4">Manage releases</Link>
    </div>
  </section>;
}
