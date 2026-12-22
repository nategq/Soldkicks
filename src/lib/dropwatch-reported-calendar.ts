export type RoadmapRelease={
  brand:string;name:string;sku:string|null;colorway:string|null;reportedDate:string|null;retailUsd:number|null;
  voteId?:string;official?:boolean;windowLabel?:string;windowYear?:number;sources:readonly (readonly string[])[];
};
const normalizeSku=(s:string)=>s.trim().toUpperCase();
const key=(r:RoadmapRelease)=>r.brand.trim().toLowerCase()+'|'+(r.sku?normalizeSku(r.sku):r.name.trim().toLowerCase());
export function selectReportedRoadmap(rows:readonly RoadmapRelease[],today:string,visibleSkus:readonly string[],brandKey?:string){
  const inCalendar=new Set(visibleSkus.map(normalizeSku));
  const unique=new Map<string,RoadmapRelease>();
  for(const row of rows){
    if(brandKey&&row.brand.toLowerCase()!==brandKey||row.sku&&inCalendar.has(normalizeSku(row.sku)))continue;
    if(row.reportedDate){
      if(!/^\d{4}-(?:0[1-9]|1[0-2])(?:-\d{2})?$/.test(row.reportedDate)||
        row.reportedDate<(row.reportedDate.length===7?today.slice(0,7):today))continue;
      if(row.reportedDate.length===10){
        const t=Date.parse(row.reportedDate+'T00:00:00Z');
        if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==row.reportedDate)continue;
      }
    }else if(!row.windowLabel||typeof row.windowYear!=='number'||!Number.isInteger(row.windowYear)||row.windowYear<Number(today.slice(0,4)))continue;
    unique.set(key(row),row);
  }
  return [...unique.values()].sort((a,b)=>{
    // Exact/month reports have a calendar order. Broader named windows stay
    // separate and after the dated rows; never assign an invented date to them.
    if(a.reportedDate&&b.reportedDate)return a.reportedDate.localeCompare(b.reportedDate)||a.name.localeCompare(b.name);
    if(a.reportedDate)return -1;if(b.reportedDate)return 1;
    return (a.windowYear??Infinity)-(b.windowYear??Infinity)||a.name.localeCompare(b.name);
  });
}

/** Stable internal voting identity independent of any tentative date or missing SKU. */
export function reportedVotePayload(rows:readonly RoadmapRelease[],today:string,confirmedSkus:readonly string[]){
  return selectReportedRoadmap(rows,today,confirmedSkus).map(row=>{
    if(!row.voteId||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.voteId))throw new Error('Missing permanent reported vote ID');
    const d=row.reportedDate;
    const expires_on=d?.length===10?d:d?d+'-'+String(new Date(Date.UTC(Number(d.slice(0,4)),Number(d.slice(5,7)),0)).getUTCDate()).padStart(2,'0'):`${row.windowYear}-12-31`;
    return {id:row.voteId,brand:row.brand,sku:row.sku,expires_on};
  });
}
