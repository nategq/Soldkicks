// KicksDB GOAT Standard endpoint, not a paid real-time or traits endpoint.
// https://docs.kicks.dev/recipes/goat-get-product
// https://docs.kicks.dev/recipes/filters
const pageSize=100;
const maxResponseBytes=2*1024*1024;
const brandAliases={
  Jordan:['Air Jordan','Jordan'],
  Nike:['Nike'],
  Reebok:['Reebok'],
  adidas:['adidas'],
  'New Balance':['New Balance'],
  ASICS:['ASICS'],
} as const;

type JsonRecord=Record<string,unknown>;
type CanonicalBrand=keyof typeof brandAliases;
export type KicksDbRelease={
  brand:CanonicalBrand;model_name:string;colorway:string|null;style_code_sku:string; release_date:string;
  retail_price_cents:number|null;source_url:string;image_url:string|null;
};

export type KicksDbPageParams={apiKey:string;brand:string;start:string;end:string;page:number};

function object(value:unknown):JsonRecord|null{
  return value&&typeof value==='object'&&!Array.isArray(value)?value as JsonRecord:null;
}

function asText(value:unknown,max=120){
  if(typeof value!=='string')return '';
  return Array.from(value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim()).slice(0,max).join('');
}

function canonicalBrand(value:unknown):CanonicalBrand|undefined{
  const name=asText(value,64).toLowerCase();
  return (Object.keys(brandAliases) as CanonicalBrand[]).find(brand=>brandAliases[brand].some(alias=>alias.toLowerCase()===name));
}

function validCalendarDate(value:string){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'2000-01-01'||value>'2099-12-31')return false;
  const parsed=new Date(value);
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}

function exactReleaseDate(value:unknown){
  if(typeof value!=='string')return null;
  const trimmed=value.trim();
  const indexed=trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  const iso=trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2}))?$/);
  // The API encodes a calendar date as an ISO timestamp, often at 23:59:59.999Z.
  // Use the stated date, not a local timezone conversion and not a countdown time.
  const date=indexed?indexed[1]+'-'+indexed[2]+'-'+indexed[3]:iso?.[1];
  return date&&validCalendarDate(date)&&(!trimmed.includes('T')||Number.isFinite(Date.parse(trimmed)))?date:null;
}

function secure(value:unknown){
  if(typeof value!=='string'||value.length>2048||/[\u0000-\u0020\\]/.test(value))return null;
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&!url.hash?url:null;
  }catch{return null;}
}

export function isKicksDbImageUrl(value:string){
  const url=secure(value);
  return Boolean(url&&url.hostname==='image.goat.com'&&
    /^\/(?:\d{2,4}\/)?attachments\/product_template_(?:additional_)?pictures\/images\//.test(url.pathname)&&
    /\.(?:jpe?g|png|webp)$/i.test(url.pathname));
}

function goatProductUrl(product:JsonRecord){
  const direct=secure(product.link);
  if(direct&&(direct.hostname==='goat.com'||direct.hostname==='www.goat.com')&&/^\/sneakers\/[a-z0-9-]{1,240}\/?$/.test(direct.pathname)){
    return 'https://www.goat.com'+direct.pathname.replace(/\/$/,'');
  }
  return typeof product.slug==='string'&&/^[a-z0-9-]{1,240}$/.test(product.slug)?'https://www.goat.com/sneakers/'+product.slug:null;
}

function styleCode(value:unknown,brand:CanonicalBrand){
  if(typeof value!=='string'||value.length>64)return null;
  const sku=value.toUpperCase().trim().replace(/ +/g,' ');
  if(!/^[A-Z0-9][A-Z0-9 ._-]{2,63}$/.test(sku)||!/\d/.test(sku))return null;
  if(brand==='Nike'||brand==='Jordan'||brand==='ASICS')return sku.replace(/^([A-Z0-9]+) (\d{3})$/,'$1-$2');
  return sku;
}

function usMsrp(value:unknown){
  const prices=object(value);
  // Only an explicitly USD/US-keyed retail price. Never use variant or ask prices.
  // The schema does not guarantee a value; ambiguous amount objects are ignored.
  const amount=prices?.USD??prices?.USD_US??prices?.US;
  const dollars=typeof amount==='number'?amount:typeof amount==='string'&&/^\d{1,5}(?:\.\d{1,2})?$/.test(amount)?Number(amount):NaN;
  return dollars>0&&dollars<=100000?Math.round(dollars*100):null;
}

export function normalizeKicksDbProduct(value:unknown,requestedBrand:string,start:string,end:string):KicksDbRelease|null{
  const item=object(value);
  if(!item||asText(item.product_type,32).toLowerCase()!=='sneakers')return null;
  const brand=canonicalBrand(item.brand);
  const release_date=exactReleaseDate(item.release_date);
  if(!brand||brand!==canonicalBrand(requestedBrand)||!release_date||release_date<start||release_date>=end)return null;
  const style_code_sku=styleCode(item.sku,brand);
  const model_name=asText(item.name)||asText(item.model);
  const source_url=goatProductUrl(item);
  if(!style_code_sku||!model_name||!source_url)return null;
  const imageCandidates=[item.image_url,...(Array.isArray(item.images)?item.images.slice(0,8):[])];
  const image_url=imageCandidates.find((value):value is string=>typeof value==='string'&&isKicksDbImageUrl(value))??null;
  return {brand,model_name,colorway:asText(item.colorway)||null,style_code_sku,release_date,retail_price_cents:usMsrp(item.retail_prices),source_url,image_url};
}

export function kicksDbPageUrl({brand,start,end,page}:Omit<KicksDbPageParams,'apiKey'>){
  const key=canonicalBrand(brand);
  if(!key||!validCalendarDate(start)||!validCalendarDate(end)||start>=end||!Number.isInteger(page)||page<1||page>1000){
    throw new Error('Invalid KicksDB catalog range');
  }
  const aliases=brandAliases[key].map(name=>'brand = "'+name+'"').join(' OR ');
  const filters='('+aliases+') AND product_type = "sneakers" AND release_date >= "'+
    start.replaceAll('-','')+'" AND release_date < "'+end.replaceAll('-','')+'"';
  const url=new URL('https://api.kicks.dev/v3/goat/products');
  url.search=new URLSearchParams({filters,market:'US',sort:'release_date:asc',limit:String(pageSize),page:String(page)}).toString();
  return url;
}

async function boundedJson(response:Response):Promise<unknown>{
  if(!response.body||Number(response.headers.get('content-length'))>maxResponseBytes){
    await response.body?.cancel();
    throw new Error('KicksDB response exceeds catalog limits');
  }
  const reader=response.body.getReader();
  const decoder=new TextDecoder();
  let length=0, json='';
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>maxResponseBytes){
        await reader.cancel();
        throw new Error('KicksDB response exceeds catalog limits');
      }
      json+=decoder.decode(value,{stream:true});
    }
  }finally{reader.releaseLock();}
  try{return JSON.parse(json+decoder.decode());}
  catch{throw new Error('KicksDB returned invalid catalog JSON');}
}

export async function fetchKicksDbPage({apiKey,...range}:KicksDbPageParams){
  if(!apiKey||/[\s\u0000-\u001f\u007f]/.test(apiKey))throw new Error('KicksDB API key is not configured');
  const url=kicksDbPageUrl(range);
  const response=await fetch(url,{
    headers:{Authorization:'Bearer '+apiKey,Accept:'application/json'},signal:AbortSignal.timeout(5000),redirect:'error',cache:'no-store',
  });
  if(!response.ok){
    await response.body?.cancel();
    throw new Error('KicksDB catalog request failed (HTTP '+response.status+')');
  }
  const document=object(await boundedJson(response));
  if(!document||(!Array.isArray(document.data)&&document.data!==null))throw new Error('KicksDB catalog response has no product list');
  const rows=Array.isArray(document.data)?document.data:[];
  if(rows.length>pageSize)throw new Error('KicksDB catalog exceeded page size');
  const meta=object(document.meta);
  const perPage=typeof meta?.per_page==='number'&&Number.isInteger(meta.per_page)&&meta.per_page>0?meta.per_page:pageSize;
  const total=typeof meta?.total==='number'&&Number.isInteger(meta.total)&&meta.total>=0?meta.total:null;
  const products=new Map<string,KicksDbRelease>();
  for(const row of rows){
    const release=normalizeKicksDbProduct(row,range.brand,range.start,range.end);
    if(!release)continue;
    const found=products.get(release.style_code_sku);
    if(!found||(!found.image_url&&release.image_url))products.set(release.style_code_sku,release);
  }
  return {products:[...products.values()],hasMore:rows.length>0&&(total===null?rows.length>=perPage:range.page*perPage<total)};
}
