import releases from '@/data/dropwatch-reported-releases.json';
import approved from '@/data/dropwatch-approved.json';
import {listRadarPhotoUrls} from '@/lib/dropwatch-radar-photos';
import {selectReportedRoadmap,type RoadmapRelease} from '@/lib/dropwatch-reported-calendar';
import DropWatchRadarVisual from './DropWatchRadarVisual';
import styles from './DropWatchShelf.module.css';

const dateLabel=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'medium'});
const monthLabel=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'long',year:'numeric'});
const retailLabel=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2});
const listClass=(compact:boolean)=>compact?styles.shelf:'grid gap-3 sm:grid-cols-2 xl:grid-cols-3';
const cardClass='min-w-0 space-y-2 rounded-xl border border-[#006BB6] bg-[#0b233b] p-4';
const dateText=(row:RoadmapRelease)=>row.reportedDate?(
  row.reportedDate.length===7?monthLabel.format(new Date(row.reportedDate+'-01T00:00:00Z'))+' · day to be confirmed':
    dateLabel.format(new Date(row.reportedDate+'T00:00:00Z'))
):row.windowLabel+' · exact date to be confirmed';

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
          const photoUrl=row.sku?photos.get(row.sku):undefined;
          return <li key={row.brand+'|'+(row.sku??row.name)} className={cardClass}>
            <DropWatchRadarVisual key={photoUrl??row.sku??row.name} photoUrl={photoUrl} name={row.name}/>
            <p className="text-xs font-bold text-[#ffac63]">{dateText(row)}</p>
            <p className="text-xs text-blue-100">{row.official?'Official announcement · details pending':'Reported / Unconfirmed'}</p>
            <h3 className="text-base font-semibold">{row.name}</h3>
            <p className="text-sm text-blue-100">{row.brand}{row.colorway?' · '+row.colorway:''}</p>
            <p className="text-sm text-blue-100">{row.sku?'Style '+row.sku:'Style code pending'}{row.retailUsd===null?' · Retail pending':' · '+retailLabel.format(row.retailUsd)+(row.official?' retail':' reported retail')}</p>
            <details className="text-xs text-blue-100">
              <summary className="cursor-pointer">Release sources</summary>
              <ul className="mt-1 space-y-1">{row.sources.map(([label,url])=><li key={url}><a href={url} rel="noreferrer" className="underline">{label}</a></li>)}</ul>
            </details>
          </li>;
        })}
      </ul>
    </section>;
}
