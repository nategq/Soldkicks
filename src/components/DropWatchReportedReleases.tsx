import releases from '@/data/dropwatch-reported-releases.json';
import {listRadarPhotoUrls} from '@/lib/dropwatch-radar-photos';
import DropWatchRadarVisual from './DropWatchRadarVisual';

const dateLabel=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'medium'});
const monthLabel=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'long',year:'numeric'});

export default async function DropWatchReportedReleases({today,brandKey,visibleSkus}:{today:string;brandKey?:string;visibleSkus:readonly string[]}){
  const inCalendar=new Set(visibleSkus.map(sku=>sku.trim().toUpperCase()));
  const rows=releases.filter(row=>(!brandKey||row.brand.toLowerCase()===brandKey)
    && !inCalendar.has(row.sku)
    && row.reportedDate>=(row.reportedDate.length===7?today.slice(0,7):today))
    .sort((a,b)=>a.reportedDate.localeCompare(b.reportedDate)||a.sku.localeCompare(b.sku));
  if(!rows.length)return null;
  const photos=await listRadarPhotoUrls(rows);
  return <section aria-labelledby="dropwatch-reported-heading" className="space-y-3">
    <div>
      <h2 id="dropwatch-reported-heading">On the DropWatch™ radar</h2>
      <p className="text-sm text-blue-100">Reported U.S. releases, separate from the confirmed calendar. Dates and retail prices may change.</p>
    </div>
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map(row=>{
        const monthOnly=row.reportedDate.length===7;
        const date=new Date((monthOnly?row.reportedDate+'-01':row.reportedDate)+'T00:00:00Z');
        return <li key={row.sku} className="space-y-2 rounded-xl border border-[#006BB6] bg-[#0b233b] p-4">
          <DropWatchRadarVisual key={photos.get(row.sku)??row.sku} photoUrl={photos.get(row.sku)} name={row.name}/>
          <p className="text-xs font-bold text-[#ffac63]">{(monthOnly?monthLabel:dateLabel).format(date)}{monthOnly?' · day to be confirmed':''}</p>
          <h3 className="text-base font-semibold">{row.name}</h3>
          <p className="text-sm text-blue-100">{row.brand} · {row.colorway}</p>
          <p className="text-sm text-blue-100">Style {row.sku} · ${row.retailUsd} reported retail</p>
          <details className="text-xs text-blue-100">
            <summary className="cursor-pointer">Release sources</summary>
            <ul className="mt-1 space-y-1">{row.sources.map(([label,url])=><li key={url}><a href={url} rel="noreferrer" className="underline">{label}</a></li>)}</ul>
          </details>
        </li>;
      })}
    </ul>
  </section>;
}
