export const visualSearchFloor=0.85;
export const visualComparisonFloor=0.83;

export function selectVisualCatalogMatch(rows:readonly {catalog_id:string;similarity:number}[],preview:boolean){
  const [top,runner]=rows;
  const floor=preview?0.875:0.89;
  if(!top||!Number.isFinite(top.similarity)||top.similarity<floor)return null;
  // At the new lower bound, require a stronger lead than the established path.
  // The query includes scores down to 0.83, so a missing runner cannot hide a close result.
  const lead=top.similarity-(runner?.similarity??visualComparisonFloor);
  if(!Number.isFinite(lead)||lead+1e-9<(!preview&&top.similarity<0.90?0.06:0.04))return null;
  return top.catalog_id;
}
