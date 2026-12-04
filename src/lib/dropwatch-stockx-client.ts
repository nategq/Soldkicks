// Pinto Studio's documented StockX browse endpoint. This is not TG4's catalog API.
// https://github.com/BelNaruto/stockx-sneaker-price-api/blob/main/examples/node/trending.mjs
const host='sneaker-database-stockx.p.rapidapi.com';
const pageSize=20;
const maxBytes=512*1024;

export const stockXBrands=['Jordan','Nike','adidas','Reebok','New Balance','ASICS','Gucci'] as const;
type Brand=typeof stockXBrands[number];
type JsonObject=Record<string,unknown>;
export type StockXRelease={
  brand:Brand; model_name:string; colorway:string|null; style_code_sku:string;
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
  if(productType&&productType!=='sneakers'&&productType!=='shoes')return null;
  const brand=canonicalBrand(row.brand);
  if(!brand||brand!==canonicalBrand(requestedBrand))return null;
  const rawSku=row.styleId??row.sku;
  if(typeof rawSku!=='string'||rawSku.length>64)return null;
  const sku=rawSku.trim().toUpperCase().replace(/ +/g,' ');
  if(!/^[A-Z0-9][A-Z0-9 ._/-]{2,63}$/.test(sku)||!/\d/.test(sku))return null;
  const style_code_sku=['Jordan','Nike','ASICS'].includes(brand)?sku.replace(/^([A-Z0-9]+) (\d{3})$/,'$1-$2'):sku;
  const model_name=clean(row.title)||clean(row.name)||clean(row.model);
  const official=safeUrl(row.url);
  const path=official&&(official.hostname==='stockx.com'||official.hostname==='www.stockx.com')?official.pathname.slice(1):null;
  const slugPattern=/^[a-z0-9-]{1,240}$/;
  const slug=typeof row.urlKey==='string'&&slugPattern.test(row.urlKey)?row.urlKey:path&&slugPattern.test(path)?path:null;
  if(!model_name||!slug)return null;
  const image=object(row.image);
  const image_url=[row.image,image?.url,image?.original,image?.small,row.imageUrl].find((v):v is string=>
    typeof v==='string'&&isStockXImageUrl(v))??null;
  return {
    brand,model_name,colorway:clean(row.colorway)||null,style_code_sku,
    release_date:releaseDay(row.releaseDate),retail_price_cents:explicitRetail(row),
    source_url:'https://stockx.com/'+slug,image_url,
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

function quotaRemaining(headers:Headers){
  const raw=headers.get('x-ratelimit-requests-remaining');
  return raw&&/^\d{1,12}$/.test(raw)?Number(raw):null;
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
    const old=products.get(row.style_code_sku);
    if(!old){products.set(row.style_code_sku,row);continue;}
    const newer=(row.release_date??'')>(old.release_date??'')?row:old;
    products.set(row.style_code_sku,{
      ...newer,image_url:newer.image_url??old.image_url??row.image_url,
      retail_price_cents:newer.retail_price_cents??old.retail_price_cents??row.retail_price_cents,
    });
  }
  return {products:[...products.values()],remaining:quotaRemaining(response.headers),hasMore:rows.length===pageSize&&page<25};
}
