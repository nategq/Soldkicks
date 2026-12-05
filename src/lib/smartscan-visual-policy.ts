export const visualSearchFloor=0.85;

export function selectVisualCatalogMatch(rows:readonly {catalog_id:string;similarity:number}[],preview:boolean){
  const [top,runner]=rows;
  // Calibrated against alternate side views of the three owned Preview pairs.
  // Keep the live threshold stricter pending a broader device/photo set.
  const floor=preview?0.875:0.90;
  if(!top||!Number.isFinite(top.similarity)||top.similarity<floor)return null;
  if(runner&&(!Number.isFinite(runner.similarity)||top.similarity-runner.similarity<0.04))return null;
  return top.catalog_id;
}
