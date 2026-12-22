import releases from '@/data/dropwatch-reported-releases.json';
import approved from '@/data/dropwatch-approved.json';
import {listRadarPhotoUrls} from '@/lib/dropwatch-radar-photos';
import {selectReportedRoadmap,type RoadmapRelease} from '@/lib/dropwatch-reported-calendar';
import DropWatchRadarVisual from './DropWatchRadarVisual';
import styles from './DropWatchShelf.module.css';
import FootwearCommunityFeedback from './FootwearCommunityFeedback';
import {footwearCommunityEnabled} from '@/lib/footwear-community-environment';

const dateLabel=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'medium'});
const monthLabel=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'long',year:'numeric'});
const retailLabel=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2});
const listClass=(compact:boolean)=>compact?styles.shelf:'grid gap-3 sm:grid-cols-2 xl:grid-cols-3';
const cardClass='flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-[#006BB6] bg-[#0b233b]';
const dateText=(row:RoadmapRelease)=>row.reportedDate?(
  row.reportedDate.length===7?monthLabel.format(new Date(row.reportedDate+'-01T00:00:00Z'))+' (day to be confirmed)':
    dateLabel.format(new Date(row.reportedDate+'T00:00:00Z'))
):row.windowLabel+' (exact date to be confirmed)';

export default async function DropWatchReportedReleases({today,brandKey,visibleSkus,compact=false}:{today:string;brandKey?:string;visibleSkus:readonly string[];compact?:boolean}){
  // The reviewed feed is imported through the existing authorized process.
  // Never bypass administrator publication settings by displaying its rows
  // directly. Use it only to suppress duplicate reported entries for exact SKUs.
  const rows=selectReportedRoadmap(releases,today,[...visibleSkus,...approved.map(row=>row.style_code_sku)],brandKey);
  if(!rows.length)return null;
  const photos=await listRadarPhotoUrls(rows.flatMap(row=>row.sku?[{brand:row.brand,sku:row.sku}]:[]));
  return <section aria-labelledby="dropwatch-reported-heading" className="space-y-3">
      <div>
        <h2 id="dropwatch-reported-heading">On the DropWatch™ radar</h2>
        <p className="text-sm text-blue-100">Reported U.S. releases and official announcements awaiting exact calendar details. Dates, region and retail prices may change. These are separate from confirmed calendar cards.</p>
      </div>
      <ul aria-label={compact?'Swipe or scroll through reported release windows':undefined} tabIndex={compact?0:undefined} className={listClass(compact)}>
        {rows.map(row=>{
          const photoUrl=row.sku?photos.get(row.brand+'|'+row.sku):undefined;
          return <li key={row.brand+'|'+(row.sku??row.name)} className={cardClass}>
            <DropWatchRadarVisual key={photoUrl??row.sku??row.name} photoUrl={photoUrl} name={row.name} square={compact}/>
            <div className="flex flex-1 flex-col gap-2 px-2 py-2 sm:p-3">
            <p className="text-xs font-bold text-[#ffac63] wrap-break-word">{row.reportedDate?<time dateTime={row.reportedDate}>{dateText(row)}</time>:dateText(row)}</p>
            <p className="text-[11px] font-semibold text-blue-100 wrap-break-word">{row.official?'Official announcement (details pending)':'Reported / unconfirmed'}</p>
            <h3 className="text-sm font-extrabold leading-snug wrap-break-word">{row.name}</h3>
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-100">{row.brand}</p>
            <p className="text-xs leading-snug text-zinc-300 wrap-break-word">{row.colorway||'Colorway details pending'}</p>
            <p className="text-xs text-blue-100">{row.retailUsd===null?'Retail price pending':retailLabel.format(row.retailUsd)+(row.official?' US retail':' reported US retail')}</p>
            <p className="text-[11px] text-zinc-300 wrap-break-word">{row.sku?'Style '+row.sku:'Style code pending'}</p>
            <details className="text-xs text-blue-100">
              <summary className="cursor-pointer">Release sources</summary>
              <ul className="mt-1 space-y-1">{row.sources.map(([label,url])=><li key={url}><a href={url} rel="noreferrer" className="underline">{label}</a></li>)}</ul>
            </details>
            </div>
            {row.voteId&&footwearCommunityEnabled()&&<FootwearCommunityFeedback kind="reported" id={row.voteId} compact/>}
          </li>;
        })}
      </ul>
    </section>;
}
