// A bounded, insert-only operator tool. Dry run is offline; --apply can target only the
// dedicated SoldKicks Sandbox. Never fetches source pages or imports media or guest content.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {catalogMetadataText,normalizeCatalogSku,verifiedProductUrl} from '../src/lib/smartscan-manufacturer.mjs';
export {verifiedProductUrl};

export const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
const seedUrl=new URL('../data/smartscan/trusted-sku-seeds.json',import.meta.url);
function candidate(row){
  const brand=catalogMetadataText(row.brand,64);
  const model=catalogMetadataText(row.model??row.model_name,100);
  const style_code=normalizeCatalogSku(row.style_code??row.style_code_sku);
  const source=style_code?verifiedProductUrl(brand,row.source_url,style_code):'';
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
  for(const row of seeds)add(candidate(row));
  for(const row of releases){
    if(row.published===true&&row.status==='confirmed'&&row.feed_revision>0)add(candidate(row));
  }
  return [...plan.values()];
}
export function assertSandbox(url,key){
  if(url?.replace(/\/$/,'')!==sandbox||!/^sb_secret_[A-Za-z0-9_-]{20,}$/.test(key??''))
    throw new Error('Requires the exact SoldKicks Sandbox URL and dedicated Supabase secret.');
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
    if(args.some(flag=>flag!=='--apply'&&flag!=='--sandbox-plan')||args.length>1)throw new Error('Use no flag, --sandbox-plan, or --apply.');
    if(!args.length)console.log(JSON.stringify({planned:planCatalog(seeds).map(row=>row.style_code),inserted:0}));
    else console.log(JSON.stringify(await importSandbox({url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY,seeds,apply:args[0]==='--apply'})));
  }catch(error){
    const message=error instanceof Error?error.message:'Catalog import stopped.';
    console.error(/^(?:Requires|Could not read|Catalog import stopped at|Use no flag)/.test(message)?message:'Catalog import stopped before completing.');
    process.exitCode=1;
  }
}
