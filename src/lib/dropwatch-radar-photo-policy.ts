export type RadarIdentity={sku:string;brand:string};
export type RadarPhotoCandidate={sku:string;brand:string;path:string|null;approved:boolean;source:'release'|'catalog'};
const uuid='[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const ext='\\.(?:jpg|png|webp)$';
const adminReleasePath=new RegExp('^'+uuid+'/'+uuid+ext,'i');
const optedInCatalogPath=new RegExp('^catalog/dropwatch-approved-'+uuid+ext,'i');
const sku=(s:string)=>s.trim().toUpperCase();
const brand=(s:string)=>s.trim().toLowerCase();
const ref=(row:RadarPhotoCandidate)=>{
  if(!row.approved||!row.path?.match(row.source==='release'?adminReleasePath:optedInCatalogPath))return null;
  return {path:row.path,bucket:row.source==='release'?'dropwatch-images':'sneaker-photos'} as const;
};
export function radarPhotoReference(identity:RadarIdentity,candidates:readonly RadarPhotoCandidate[]){
  const matches=candidates.filter(row=>sku(row.sku)===sku(identity.sku)&&brand(row.brand)===brand(identity.brand));
  for(const source of ['release','catalog'] as const){
    const photos=matches.filter(row=>row.source===source).map(ref).filter(photo=>photo!==null);
    // No guessing among different approved photos for a duplicated identity.
    if(new Set(photos.map(photo=>photo.path)).size>1)return null;
    if(photos.length)return photos[0];
  }
  return null;
}
