// A bounded, insert-only operator tool. Dry run is offline; --apply can target only the
// dedicated SoldKicks Sandbox. Never fetches source pages or imports media or guest content.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {catalogMetadataText,normalizeCatalogSku,verifiedProductUrl} from '../src/lib/smartscan-manufacturer.mjs';
export {verifiedProductUrl};

export const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
// The manufacturer's live storefront no longer serves this discontinued PDP.
const editorialSourceByStyle = new Map([
  ['adidas:IH5564', 'https://news.adidas.com/adizero-range/adidas-launches-adizero-adios-pro-evo-1---the-future-of-racing.-at-its-lightest-/s/92fc11e6-105a-4c84-a196-81eca4044ad9'],
]);
const seedUrl=new URL('../data/smartscan/trusted-sku-seeds.json',import.meta.url);
function candidate(row,{editorial=false}={}){
  const brand=catalogMetadataText(row.brand,64);
  const model=catalogMetadataText(row.model??row.model_name,100);
  const style_code=normalizeCatalogSku(row.style_code??row.style_code_sku);
  const reviewedSource = editorial ? editorialSourceByStyle.get(brand.toLowerCase()+':'+style_code) : undefined;
  const source=style_code ? (reviewedSource && row.source_url===reviewedSource ? reviewedSource
    : verifiedProductUrl(brand,row.source_url,style_code,{allowEditorialLaunch:editorial})) : '';
  if(!brand||!model||!style_code||!source)return null;
  const retail=row.retail_price_cents;
  return {
    brand,model,style_code,colorway:catalogMetadataText(row.colorway,150)||null,
    retail_price_cents:Number.isInteger(retail)&&retail>0&&retail<=1_000_000?retail:null,
    description:'Product identity: '+source,review_status:'approved',
  };
}
export function planCatalog(seeds,releases=[]){
  const plan=new Map();
  const collisions=new Set();
  const add=entry=>{
    if(!entry||collisions.has(entry.style_code))return;
    const old=plan.get(entry.style_code);
    if(old&&old.brand.toLowerCase()!==entry.brand.toLowerCase()){
      plan.delete(entry.style_code);collisions.add(entry.style_code);return;
    }
    if(!old)plan.set(entry.style_code,entry);
  };
  // Popular shortlist first, then official recent drops. Existing catalog rows always win.
  for(const row of seeds)add(candidate(row,{editorial:true}));
  for(const row of releases){
    if(row.published===true&&row.status==='confirmed'&&row.feed_revision>0)add(candidate(row));
  }
  return [...plan.values()];
}
export function catalogPlanSummary(plan){
  return plan.reduce((summary,row)=>{
    summary.total++;
    summary.byBrand[row.brand]=(summary.byBrand[row.brand]??0)+1;
    if(row.retail_price_cents!==null)summary.withUsRetailPrice++;
    return summary;
  },{total:0,byBrand:Object.create(null),withUsRetailPrice:0});
}
export function assertSandbox(url,key){
  if(url?.replace(/\/$/,'')!==sandbox||!/^sb_secret_[A-Za-z0-9_-]{20,}$/.test(key??''))
    throw new Error('Requires the exact SoldKicks Sandbox URL and dedicated Supabase secret.');
}
export async function sandboxReferenceCounts({url,key,request=fetch}){
  assertSandbox(url,key);
  async function count(filters=''){
    const response=await request(sandbox+'/rest/v1/sneaker_catalog?select=id'+filters,{
      method:'HEAD',redirect:'error',signal:AbortSignal.timeout(12_000),
      headers:{apikey:key,Prefer:'count=exact',Range:'0-0'},
    });
    const value=response.headers.get('content-range')?.match(/\/(\d+)$/)?.[1];
    if(!response.ok||value===undefined||!Number.isSafeInteger(Number(value)))throw new Error('Could not read reference counts from the Sandbox.');
    return Number(value);
  }
  const approved='&review_status=eq.approved';
  const photos='&reference_photo_path=not.is.null';
  const compatible='&image_embedding=not.is.null&embedding_model=eq.openai%2Fclip-vit-base-patch32';
  const [total,approvedCount,withApprovedPhoto,compatibleEmbeddings,withPhotoAndEmbedding]=await Promise.all([
    count(),count(approved),count(approved+photos),count(approved+compatible),count(approved+photos+compatible),
  ]);
  return {total,approved:approvedCount,withApprovedPhoto,compatibleEmbeddings,withPhotoAndEmbedding};
}
export async function importSandbox({url,key,request=fetch,seeds,apply=false}){
  assertSandbox(url,key);
  async function call(path,init={}){
    return request(sandbox+'/rest/v1/'+path,{
      ...init,redirect:'error',signal:AbortSignal.timeout(12_000),
      headers:{apikey:key,'Content-Type':'application/json',...init.headers},
    });
  }
  const list=await call('releases?select=brand,model_name,style_code_sku,colorway,retail_price_cents,source_url,published,status,feed_revision&published=eq.true&status=eq.confirmed&feed_revision=gt.0&order=release_date.desc,id.desc&limit=150');
  if(!list.ok)throw new Error('Could not read confirmed releases from the Sandbox.');
  const plan=planCatalog(seeds,await list.json());
  if(!apply)return {planned:plan.length,inserted:0,existing:0};
  let inserted=0,existing=0;
  for(const row of plan){
    const response=await call('sneaker_catalog',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(row)});
    if(response.ok){inserted++;continue;}
    if(response.status===409&&(await response.json())?.code==='23505'){existing++;continue;}
    throw new Error('Catalog import stopped at '+row.style_code+' (HTTP '+response.status+'). Safe to retry.');
  }
  return {planned:plan.length,inserted,existing};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const seeds=JSON.parse(await readFile(seedUrl,'utf8'));
    const args=process.argv.slice(2);
    if(args.some(flag=>!['--apply','--sandbox-plan','--summary','--sandbox-reference-status'].includes(flag))||args.length>1)throw new Error('Use no flag, --summary, --sandbox-plan, --sandbox-reference-status, or --apply.');
    if(!args.length)console.log(JSON.stringify({planned:planCatalog(seeds).map(row=>row.style_code),inserted:0}));
    else if(args[0]==='--summary')console.log(JSON.stringify(catalogPlanSummary(planCatalog(seeds))));
    else if(args[0]==='--sandbox-reference-status')console.log(JSON.stringify(await sandboxReferenceCounts({url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY})));
    else console.log(JSON.stringify(await importSandbox({url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY,seeds,apply:args[0]==='--apply'})));
  }catch(error){
    const message=error instanceof Error?error.message:'Catalog import stopped.';
    console.error(/^(?:Requires|Could not read|Catalog import stopped at|Use no flag)/.test(message)?message:'Catalog import stopped before completing.');
    process.exitCode=1;
  }
}
