// The Sneaker Database lists origin examples under /v2/sneakers. Its RapidAPI gateway
// exposes /sneakers, as exercised by the SDK's getSneakers integration tests.
// https://rapidapi.com/tg4-solutions-tg4-solutions-default/api/the-sneaker-database
// https://github.com/angelxmoreno/sneakerdb-client/tree/main/src
const host='the-sneaker-database.p.rapidapi.com';
const size=100;
const maxBytes=2*1024*1024;
const source='https://thesneakerdatabase.com/sneakers';

const brands={
  jordan:'Jordan',nike:'Nike',reebok:'Reebok',adidas:'adidas','new balance':'New Balance',asics:'ASICS',
} as const;
type BrandKey=keyof typeof brands;
type JsonObject=Record<string,unknown>;
export type RapidApiRelease={
  brand:typeof brands[BrandKey]; model_name:string; colorway:string|null; style_code_sku:string;
  release_date:string; retail_price_cents:number|null; source_url:string; image_url:string|null;
};
type Query={brand:string;start:string;end:string;page:number};

function object(value:unknown):JsonObject|null{
  return value&&typeof value==='object'&&!Array.isArray(value)?value as JsonObject:null;
}
function clean(value:unknown,max:number){
  return typeof value==='string'?Array.from(value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim()).slice(0,max).join(''):'';
}
function key(value:unknown){
  const brand=clean(value,64).toLowerCase();
  return brand==='air jordan'?'jordan':Object.hasOwn(brands,brand)?brand as BrandKey:null;
}
function releaseDay(value:unknown){
  if(typeof value!=='string')return null;
  const match=value.match(/^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d\d:\d\d))?$/);
  if(!match||match[1]<'2000-01-01'||match[1]>'2100-01-01')return null;
  const date=new Date(match[1]);
  return Number.isFinite(Date.parse(value))&&date.toISOString().slice(0,10)===match[1]?match[1]:null;
}
export function isRapidApiImageUrl(value:string){
  if(value.length>2048||/[\u0000-\u0020\\]/.test(value))return false;
  try{
    const url=new URL(value);
    if(url.protocol!=='https:'||url.port||url.username||url.password||url.hash||!/\.(?:jpe?g|png|webp)$/i.test(url.pathname))return false;
    if(url.hostname==='images.stockx.com')return /^\/images\/[^/]+$/.test(url.pathname);
    return url.hostname==='image.goat.com'&&/^\/(?:\d{2,4}\/)?attachments\/product_template_(?:additional_)?pictures\/images\//.test(url.pathname);
  }catch{return false;}
}
function usdRetail(row:JsonObject){
  const currency=clean(row.retailCurrency??row.currency,12).toUpperCase();
  // The provider's retailPrice field is separate from aftermarket estimates. Ignore
  // ambiguous currencies rather than labelling an unknown market price as US MSRP.
  const amount=row.retailPrice;
  return currency==='USD'&&typeof amount==='number'&&amount>0&&amount<=100000?Math.round(amount*100):null;
}
export function normalizeRapidApiProduct(value:unknown,range:Query):RapidApiRelease|null{
  const row=object(value);
  if(!row)return null;
  const brand=key(row.brand);
  const release_date=releaseDay(row.releaseDate);
  const model_name=clean(row.name,120)||clean(row.silhouette,120);
  if(!brand||brand!==key(range.brand)||!release_date||release_date<range.start||release_date>=range.end||!model_name)return null;
  const provided=typeof row.sku==='string'?row.sku.trim().toUpperCase().replace(/ +/g,' '):'';
  if(!/^[A-Z0-9][A-Z0-9 ._/-]{2,63}$/.test(provided)||!/\d/.test(provided))return null;
  const style_code_sku=brand==='nike'||brand==='jordan'||brand==='asics'?provided.replace(/^([A-Z0-9]+) (\d{3})$/,'$1-$2'):provided;
  const image=object(row.image);
  const image_url=[image?.original,image?.small,image?.thumbnail]
    .find((candidate):candidate is string=>typeof candidate==='string'&&isRapidApiImageUrl(candidate))??null;
  return {brand:brands[brand],model_name,colorway:clean(row.colorway,120)||null,style_code_sku,
    release_date,retail_price_cents:usdRetail(row),source_url:source,image_url};
}
export function rapidApiPageUrl({brand,start,end,page}:Query){
  const requested=key(brand);
  if(!requested||releaseDay(start)!==start||releaseDay(end)!==end||start>=end||!Number.isInteger(page)||page<1||page>1000){
    throw new Error('Invalid The Sneaker Database catalog range');
  }
  const url=new URL('https://'+host+'/sneakers');
  url.search=new URLSearchParams({brand:requested,releaseDate:'gte:'+start,sort:'releaseDate:asc',limit:String(size),page:String(page)}).toString();
  return url;
}
async function boundedJson(response:Response):Promise<unknown>{
  if(!response.body||Number(response.headers.get('content-length'))>maxBytes){
    await response.body?.cancel();
    throw new Error('The Sneaker Database response exceeds catalog limits');
  }
  const reader=response.body.getReader();
  const decoder=new TextDecoder();
  let length=0, body='';
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>maxBytes){
        await reader.cancel();
        throw new Error('The Sneaker Database response exceeds catalog limits');
      }
      body+=decoder.decode(value,{stream:true});
    }
  }finally{reader.releaseLock();}
  try{return JSON.parse(body+decoder.decode());}
  catch{throw new Error('The Sneaker Database returned invalid catalog JSON');}
}
export async function fetchRapidApiPage({apiKey,...range}:Query&{apiKey:string}){
  if(!apiKey||/[\s\u0000-\u001f\u007f]/.test(apiKey))throw new Error('The Sneaker Database API key is not configured');
  const response=await fetch(rapidApiPageUrl(range),{
    headers:{'X-RapidAPI-Host':host,'X-RapidAPI-Key':apiKey,Accept:'application/json'},
    signal:AbortSignal.timeout(5000),redirect:'error',cache:'no-store',
  });
  if(!response.ok){
    await response.body?.cancel();
    throw new Error('The Sneaker Database catalog request failed (HTTP '+response.status+')');
  }
  if(response.headers.get('x-rapidapi-mock-response')==='true'){
    await response.body?.cancel();
    throw new Error('The Sneaker Database returned a mock response');
  }
  const quotaNumber=(name:string)=>{
    const value=response.headers.get(name);
    return value!==null&&/^\d{1,12}$/.test(value)?Number(value):null;
  };
  // Generic quota headers can describe a provider-specific bucket, not the
  // RapidAPI free hard-stop bucket; they may tighten known allowance only.
  const freeQuota='x-rate-limit-rapid-free-plans-hard-limit';
  const freeLimit=quotaNumber(freeQuota+'-limit');
  const freeRemaining=quotaNumber(freeQuota+'-remaining');
  const freeReset=quotaNumber(freeQuota+'-reset');
  const genericRemaining=quotaNumber('x-ratelimit-requests-remaining');
  const remaining=freeLimit!==null&&freeLimit>0&&freeRemaining!==null&&freeRemaining<=freeLimit
    &&freeReset!==null&&freeReset>0
    ?Math.min(freeRemaining,genericRemaining??freeRemaining):null;
  const document=object(await boundedJson(response));
  if(!document||!Array.isArray(document.results)||document.results.length>size)throw new Error('Invalid The Sneaker Database product list');
  const products=new Map<string,RapidApiRelease>();
  let lastDate:string|null=null;
  let ascending=true;
  for(const item of document.results){
    const date=releaseDay(object(item)?.releaseDate);
    if(date){
      if(lastDate&&date<lastDate)ascending=false;
      lastDate=date;
    }
    const row=normalizeRapidApiProduct(item,range);
    if(row&&(!products.has(row.style_code_sku)||(!products.get(row.style_code_sku)?.image_url&&row.image_url))){
      products.set(row.style_code_sku,row);
    }
  }
  const count=typeof document.count==='number'&&Number.isSafeInteger(document.count)&&document.count>=0?document.count:null;
  const full=document.results.length===size;
  const more=(count!==null&&count>range.page*size)||full;
  const hasMore=more&&document.results.length>0&&!(ascending&&lastDate!==null&&lastDate>=range.end);
  return {products:[...products.values()],hasMore,remaining};
}
