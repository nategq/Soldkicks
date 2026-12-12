import 'server-only';
import {admin} from '@/lib/server';
import {homeSellerExposureKey} from '@/lib/home-seller-exposure-token';
import {exposureUuid} from '@/lib/home-seller-exposure-policy.mjs';

type ExposureTotals={
 registered:number;newlyFeatured:number;impressions:number;listingClicks:number;storefrontVisits:number;
 capped:boolean;firstObservation?:string|null;
};
const count=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null;
const display=(value:number|null)=>value===null?'Unavailable':value.toLocaleString('en-US');

async function load(){
 const client=admin();
 const [slots,eligible]=await Promise.all([client.rpc('home_fresh_seller_page'),client.rpc('home_fresh_seller_eligible_count')]);
 const ids=Array.isArray(slots.data)&&!slots.error&&slots.data.length<=50&&
  slots.data.every((row:unknown)=>Boolean(row&&typeof row==='object'&&'seller_id' in row&&
   typeof row.seller_id==='string'&&exposureUuid.test(row.seller_id)))?
   [...new Set(slots.data.map((row:{seller_id:string})=>row.seller_id))]:null;
 const eligibleCount=eligible.error?null:count(eligible.data);
 // If ranking is absent, never present a guessed "0 featured" or "0 waiting".
 const report=await client.rpc('soldkicks_admin_home_seller_exposure',{p_featured:ids??[]});
 const totals=report.error?null:report.data as ExposureTotals|null;
 return {featured:ids?.length??null,eligible:eligibleCount,
   waiting:ids&&eligibleCount!==null&&eligibleCount>=ids.length?eligibleCount-ids.length:null,totals};
}

export default async function HomeSellerExposureStats(){
 const {featured,eligible,waiting,totals}=await load().catch(()=>({featured:null,eligible:null,waiting:null,totals:null}));
 const collecting=Boolean(homeSellerExposureKey());
 const rows:[
  label:string,value:number|null,context:string
 ][]=[
  ['Registered independent sellers',count(totals?.registered),'Profiles with independent listing history or seller setup; excludes Official-only profiles and buyer sign-ups.'],
  ['Eligible active sellers',eligible,'Meets the current homepage ranking rules.'],
  ['Featured sellers',featured,'Selected for homepage placement now; a placement is not an impression.'],
  ['Newly featured',featured===null?null:count(totals?.newlyFeatured),'Currently featured sellers whose first measured homepage impression was in the last 7 UTC days.'],
  ['Waiting for a placement',waiting,'Eligible sellers not selected for the current homepage rotation.'],
 ];
 const first=totals?.firstObservation;
 return <details className="panel space-y-3">
  <summary className="cursor-pointer text-base font-semibold">Homepage seller exposure</summary>
  <dl className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-3">
   {rows.map(([label,value,context])=><div key={label}><dt className="text-sm font-semibold">{label}</dt>
    <dd className="text-xl tabular-nums">{display(value)}</dd><dd className="muted text-sm">{context}</dd></div>)}
  </dl>
  <h3 className="text-sm font-semibold">Measured activity · last 7 UTC days</h3>
  {totals?<dl className="grid gap-3 sm:grid-cols-3">
   <div><dt>Viewable listing impressions</dt><dd className="text-xl tabular-nums">{display(count(totals.impressions))}</dd></div>
   <div><dt>Listing clicks</dt><dd className="text-xl tabular-nums">{display(count(totals.listingClicks))}</dd></div>
   <div><dt>Attributed storefront visits</dt><dd className="text-xl tabular-nums">{display(count(totals.storefrontVisits))}</dd></div>
  </dl>:<p className="muted text-sm">Measurement data is not available.</p>}
  <p className="muted text-sm">{collecting?'Measurement is enabled.':'Measurement is currently off.'} {first&&Number.isFinite(Date.parse(first))?<>First measured impression: {new Date(first).toLocaleString('en-US',{timeZone:'UTC',timeZoneName:'short'})}.</>:'No measured homepage impressions have been recorded yet.'} No historical events are inferred.</p>
  <p className="muted text-sm">An impression requires half the card on screen for one second in a visible tab. Each action counts once per browser, listing and UTC day. Shop visits count same-tab arrivals from the homepage shop link. Privacy signals and known bots are excluded when detectable. These are measured events, not unique people.</p>
  {totals?.capped&&<p className="text-amber-200">At least one day reached the measurement cap; activity for that day is an undercount.</p>}
 </details>;
}
