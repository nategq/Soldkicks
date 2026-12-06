// Pinto Studio's documented StockX browse endpoint. This is not TG4's catalog API.
// https://github.com/BelNaruto/stockx-sneaker-price-api/blob/main/examples/node/trending.mjs
const host='sneaker-database-stockx.p.rapidapi.com';
const pageSize=20;
const maxBytes=512*1024;

export const stockXBrands=['Jordan','Nike','adidas','Reebok','New Balance','ASICS','Gucci'] as const;
type Brand=typeof stockXBrands[number];
type JsonObject=Record<string,unknown>;
export type StockXRelease={
  brand:Brand; model_name:string; colorway:string|null; style_code_sku:string|null; provider_key:string;
  release_date:string|null; retail_price_cents:number|null; source_url:string; image_url:string|null;
};

function object(value:unknown):JsonObject|null{
  return value&&typeof value==='object'&&!Array.isArray(value)?value as JsonObject:null;
}

function clean(value:unknown,limit=120){
  return typeof value==='string'?Array.from(value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim()).slice(0,limit).join(''):'';
}

function canonicalBrand(value:unknown){
  const input=clean(value,64).toLowerCase();
  return input==='air jordan'?'Jordan':stockXBrands.find(brand=>brand.toLowerCase()===input);
}

function validStockXStyle(value:string,brand?:string){
  return /^[A-Z0-9][A-Z0-9 ._-]{2,63}$/i.test(value)&&
    (/\d/.test(value)||(canonicalBrand(brand)==='New Balance'&&/^[A-Z]{5,12}$/i.test(value)));
}

function safeUrl(value:unknown){
  if(typeof value!=='string'||value.length>2048||/[\u0000-\u0020\\]/.test(value))return null;
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&!url.hash?url:null;
  }catch{return null;}
}

export function isStockXImageUrl(value:string){
  const url=safeUrl(value);
  return Boolean(url&&url.hostname==='images.stockx.com'&&/^\/images\/[^/%]+?\.(?:jpe?g|png|webp)$/i.test(url.pathname));
}

function releaseDay(value:unknown){
  if(typeof value!=='string')return null;
  const match=value.match(/^(\d{4}-\d{2}-\d{2})(?:T\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d))?$/);
  if(!match||match[1]<'2000-01-01'||match[1]>'2099-12-31'||!Number.isFinite(Date.parse(value)))return null;
  return new Date(match[1]).toISOString().slice(0,10)===match[1]?match[1]:null;
}

function explicitRetail(row:JsonObject){
  const info=object(row.retailPrice);
  const currency=clean(info?.currency??info?.currencyCode??row.retailCurrency??row.currency,8).toUpperCase();
  const amount=info?.amount??row.retailPrice;
  return currency==='USD'&&typeof amount==='number'&&amount>0&&amount<=100000?Math.round(amount*100):null;
}

export function normalizeStockXProduct(value:unknown,requestedBrand:string):StockXRelease|null{
  const row=object(value);
  if(!row)return null;
  const productType=clean(row.productType??row.product_type??row.category,40).toLowerCase();
  if(productType&&!['sneakers','sneaker','shoes','shoe'].includes(productType))return null;
  const name=clean(row.title)||clean(row.name)||clean(row.model);
  const explicitBrand=object(row.brand)?.name??row.brand??row.brandName;
  const requested=canonicalBrand(requestedBrand);
  const detected=stockXBrands.find(brand=>new RegExp('^(?:air )?'+brand+'(?:$|[ -])','i').test(name));
  const brand=canonicalBrand(explicitBrand)??(!explicitBrand?detected:undefined);
  if(!brand||brand!==requested)return null;
  const rawSku=[row.styleId,row.styleCode,row.sku].find(value=>typeof value==='string'&&value.trim());
  const sku=typeof rawSku==='string'?rawSku.trim().toUpperCase().replace(/ +/g,' '):'';
  const style_code_sku=validStockXStyle(sku,brand)
    ?(['Jordan','Nike','ASICS'].includes(brand)?sku.replace(/^([A-Z0-9]+) (\d{3})$/,'$1-$2'):sku):null;
  const model_name=name;
  const official=safeUrl(row.url);
  const path=official&&(official.hostname==='stockx.com'||official.hostname==='www.stockx.com')?official.pathname.slice(1):null;
  const slugPattern=/^[a-z0-9-]{1,240}$/;
  const slug=[row.urlKey,row.slug,path?.replace(/\/$/,'')].find((value):value is string=>typeof value==='string'&&slugPattern.test(value));
  const id=[row.productId,row.product_id,row.id].map(value=>typeof value==='number'&&Number.isSafeInteger(value)?String(value):value)
    .find((value):value is string=>typeof value==='string'&&/^[a-z0-9_-]{3,128}$/i.test(value));
  const provider_key=slug?'slug:'+slug:id?'id:'+id.toLowerCase():null;
  if(!model_name||!provider_key)return null;
  const image=object(row.image);
  const media=object(row.media);
  const image_url=[row.image,image?.url,image?.original,image?.small,row.imageUrl,row.image_url,media?.imageUrl,media?.image].find((v):v is string=>
    typeof v==='string'&&isStockXImageUrl(v))??null;
  return {
    brand,model_name,colorway:clean(row.colorway)||null,style_code_sku,provider_key,
    release_date:releaseDay(row.releaseDate??row.release_date),retail_price_cents:explicitRetail(row),
    source_url:slug?'https://stockx.com/'+slug:'https://stockx.com/',image_url,
  };
}

export function stockXPageUrl({brand,page=1}:{brand:string;page?:number}){
  const query=canonicalBrand(brand);
  if(!query||!Number.isInteger(page)||page<1||page>25)throw new Error('Invalid StockX catalog query');
  const url=new URL('https://'+host+'/stockx/browse');
  url.search=new URLSearchParams({
    query,category:'sneakers',sort:'release_date',country:'US',currency:'USD',limit:String(pageSize),page:String(page),
  }).toString();
  return url;
}

async function boundedJson(response:Response){
  if(!response.body||Number(response.headers.get('content-length'))>maxBytes){
    await response.body?.cancel();
    throw new Error('StockX catalog response exceeds limits');
  }
  const reader=response.body.getReader();
  const decoder=new TextDecoder();
  let size=0,raw='';
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxBytes){await reader.cancel();throw new Error('StockX catalog response exceeds limits');}
      raw+=decoder.decode(value,{stream:true});
    }
  }finally{reader.releaseLock();}
  try{return JSON.parse(raw+decoder.decode()) as unknown;}
  catch{throw new Error('Invalid StockX catalog JSON');}
}

function quotaNumber(headers:Headers,name:string){
  const raw=headers.get(name);
  return raw&&/^\d{1,12}$/.test(raw)?Number(raw):null;
}
const quotaRemaining=(headers:Headers)=>quotaNumber(headers,'x-ratelimit-requests-remaining');

export function readStockXQuota(headers:Headers,useFullFreeQuota=false){
  const requests=quotaRemaining(headers);
  const free=quotaNumber(headers,'x-rate-limit-rapid-free-plans-hard-limit-remaining');
  const freeLimit=quotaNumber(headers,'x-rate-limit-rapid-free-plans-hard-limit-limit');
  const rawResets=[quotaNumber(headers,'x-ratelimit-requests-reset'),
    quotaNumber(headers,'x-rate-limit-rapid-free-plans-hard-limit-reset')];
  const resets=rawResets.map(x=>x!==null&&x>0&&x<=2678400?x:null);
  const actualResets=resets.filter((x):x is number=>x!==null);
  const lowResets=[requests,free].flatMap((balance,index)=>balance!==null&&balance<=(useFullFreeQuota?0:4)?[resets[index]]:[]);
  const resetSeconds=lowResets.length
    ?lowResets.some(x=>x===null)?null:Math.max(...lowResets.filter((x):x is number=>x!==null))
    :actualResets.length?Math.min(...actualResets):null;
  return {
    remaining:requests===null?free:free===null?requests:Math.min(requests,free),
    resetSeconds,
    free40:free!==null&&free<=40&&freeLimit===40&&(!useFullFreeQuota||resets[1]!==null),
  };
}

export async function fetchStockXPage({apiKey,brand,page=1}:{apiKey:string;brand:string;page?:number}){
  if(!apiKey||/[\s\u0000-\u001f\u007f]/.test(apiKey))throw new Error('StockX API key is not configured');
  const response=await fetch(stockXPageUrl({brand,page}),{
    headers:{'X-RapidAPI-Host':host,'X-RapidAPI-Key':apiKey,Accept:'application/json'},
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),
  });
  if(!response.ok||response.headers.get('x-rapidapi-mock-response')?.toLowerCase()==='true'){
    await response.body?.cancel();
    throw new Error('StockX catalog request failed (HTTP '+response.status+')');
  }
  const document=await boundedJson(response);
  const envelope=object(document);
  if(envelope?.success===false)throw new Error('StockX catalog reported a failed response');
  const content=envelope?.data??document;
  const wrapped=object(content);
  const rows=Array.isArray(content)?content:wrapped?.products??wrapped?.results??wrapped?.items;
  if(!Array.isArray(rows)||rows.length>pageSize)throw new Error('Invalid StockX catalog result list');
  const products=new Map<string,StockXRelease>();
  for(const value of rows){
    const row=normalizeStockXProduct(value,brand);
    if(!row)continue;
    const key=row.style_code_sku??'stockx:'+row.provider_key;
    const old=products.get(key);
    if(!old){products.set(key,row);continue;}
    const newer=(row.release_date??'')>(old.release_date??'')?row:old;
    products.set(key,{
      ...newer,image_url:newer.image_url??old.image_url??row.image_url,
      retail_price_cents:newer.retail_price_cents??old.retail_price_cents??row.retail_price_cents,
    });
  }
  return {products:[...products.values()],remaining:quotaRemaining(response.headers),received:rows.length,hasMore:rows.length===pageSize&&page<25};
}

const skuKey=(value:string)=>value.toUpperCase().replace(/[^A-Z0-9]/g,'');
export function stockXExactUrl(sku:string,brand?:string){
  if(!validStockXStyle(sku,brand))throw new Error('Invalid StockX style code');
  const url=new URL('https://'+host+'/stockx/product-by-style');
  url.searchParams.set('styleId',sku);
  return url;
}
export async function fetchStockXExact({apiKey,brand,sku,useFullFreeQuota=false}:{apiKey:string;brand:string;sku:string;useFullFreeQuota?:boolean}){
  if(!apiKey||/[\s\u0000-\u001f\u007f]/.test(apiKey))throw new Error('StockX API key is not configured');
  const response=await fetch(stockXExactUrl(sku,brand),{
    headers:{'X-RapidAPI-Host':host,'X-RapidAPI-Key':apiKey,Accept:'application/json'},
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),
  });
  const quota=readStockXQuota(response.headers,useFullFreeQuota);
  const remaining=quota.remaining;
  const isMock=response.headers.get('x-rapidapi-mock-response')?.toLowerCase()==='true';
  if(response.status===404&&!isMock){await response.body?.cancel();return {product:null,remaining,quota};}
  if(!response.ok||isMock){
    await response.body?.cancel();
    throw new Error('StockX exact request failed (HTTP '+response.status+')');
  }
  const document=object(await boundedJson(response));
  if(!document||document.success===false)throw new Error('StockX exact response unavailable');
  const envelope=object(document.data)??document;
  const row=normalizeStockXProduct(envelope.product??envelope,brand);
  const product=row?.style_code_sku&&skuKey(row.style_code_sku)===skuKey(sku)?row:null;
  return {product,remaining,quota};
}
