// These are product or pair-specific launch paths, not calendars, search pages or press articles.
// An editor must also supply the exact destination as the confirmed release's source.
const brands:Record<string,readonly [string,RegExp, string][]>={
  jordan:[['www.nike.com',/^\/launch\/t\/[a-z0-9-]+\/?$/i,'Nike SNKRS'],['www.nike.com',/^\/t\/[a-z0-9-]+\/[a-z0-9-]+\/?$/i,'Nike']],
  nike:[['www.nike.com',/^\/launch\/t\/[a-z0-9-]+\/?$/i,'Nike SNKRS'],['www.nike.com',/^\/t\/[a-z0-9-]+\/[a-z0-9-]+\/?$/i,'Nike']],
  adidas:[['www.adidas.com',/^\/us\/[a-z0-9-]+\/[a-z0-9]{5,10}\.html$/i,'Adidas']],
  'new balance':[['www.newbalance.com',/^\/pd\/[a-z0-9-]+\/[a-z0-9_-]+\.html$/i,'New Balance']],
  reebok:[['www.reebok.com',/^\/products\/[a-z0-9-]+\/?$/i,'Reebok']],
  asics:[['www.asics.com',/^\/us\/en-us\/[a-z0-9-]+\/p\/[a-z0-9_.-]+\.html$/i,'ASICS']],
  gucci:[['www.gucci.com',/^\/us\/en\/.+\/[a-z0-9-]+-p-[a-z0-9-]+\/?$/i,'Gucci']],
  puma:[['us.puma.com',/^\/us\/en\/pd\/[a-z0-9-]+\/\d{5,9}\/?$/i,'PUMA']],
};
const authorizedRetailers:readonly [string,RegExp,string][]=[
  ['www.footlocker.com',/^\/product\/(?:[a-z0-9-]+\/)+[a-z0-9-]+\.html$/i,'Foot Locker'],
  ['www.champssports.com',/^\/product\/(?:[a-z0-9-]+\/)+[a-z0-9-]+\.html$/i,'Champs Sports'],
  ['www.jdsports.com',/^\/store\/product\/[a-z0-9-]+\/prod\d+\/?$/i,'JD Sports'],
];
export const directDropBrandKey=(name:string)=>{
  const key=name.trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ');
  return key==='air jordan'||key==='jordan brand'?'jordan':key;
};
type Release={brand:string;source_url:string|null;status:string;style_code_sku?:string|null;release_date?:string|null;release_at?:string|null};
export function verifiedReleaseDestination(drop:Release){
  if(drop.status!=='confirmed'||!drop.source_url)return null;
  try{
    const url=new URL(drop.source_url);
    if(url.protocol!=='https:'||url.port||url.username||url.password||url.search||url.hash)return null;
    const key=directDropBrandKey(drop.brand);
    const targets=Object.hasOwn(brands,key)?brands[key]:[];
    const matches=([host,path]:[string,RegExp,string])=>
      (host===url.hostname||host==='www.'+url.hostname)&&path.test(url.pathname);
    const sku=drop.style_code_sku?.toLowerCase().replace(/[^a-z0-9]/g,'')??'';
    const retailerMatchesSku=sku.length>=6&&url.pathname.split('/').some(segment=>
      segment.toLowerCase().replace(/\.html$/,'').replace(/[^a-z0-9]/g,'')===sku);
    const match=targets.find(matches)??(retailerMatchesSku?authorizedRetailers.find(matches):null);
    return match?{url:url.href,label:match[2]}:null;
  }catch{return null;}
}

export function directDropLaunchOpen(drop:Release,now:Date,easternDay:string){
  if(drop.status!=='confirmed')return false;
  if(drop.release_at)return Date.parse(drop.release_at)<=now.getTime();
  // If the brand announced a date but not a time, allow its exact product
  // page on that Eastern calendar date without inventing a launch time.
  return Boolean(drop.release_date&&/^\d{4}-\d{2}-\d{2}$/.test(drop.release_date)&&drop.release_date<=easternDay);
}

export function directDropDestination(drop:Release,offers:readonly {id:string}[]|null,launchOpen=false){
  if(offers===null)return null; // Do not send customers elsewhere just because our inventory was temporarily unavailable.
  if(offers.length)return {kind:'soldkicks' as const,url:'#shop-release',label:'Shop on SoldKicks'};
  if(!launchOpen)return null;
  const source=verifiedReleaseDestination(drop);
  return source?{kind:'external' as const,url:source.url,label:'Shop with '+source.label}:null;
}
