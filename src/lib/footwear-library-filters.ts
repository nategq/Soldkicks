import {sandboxReferenceAsset} from './sandbox-reference-asset.mjs';

export const footwearLibraryPageSize=24;
export type LibraryParams=Record<string,string|string[]|undefined>;

function field(params:LibraryParams,name:string,length=96) {
  const value=params[name];
  return typeof value==='string' ? value.trim().slice(0,length) : '';
}
function retailCents(value:string) {
  if(!/^\d{1,7}(?:\.\d{1,2})?$/.test(value))return null;
  return Math.round(Number(value)*100);
}
export function parseFootwearLibraryFilters(params:LibraryParams){
  const min=retailCents(field(params,'min',11));
  const max=retailCents(field(params,'max',11));
  const number=field(params,'page',8);
  const page=/^[1-9]\d{0,6}$/.test(number)?Number(number):1;
  const system=field(params,'system',8).toUpperCase();
  return {
    query:field(params,'q'),brand:field(params,'brand',64),category:field(params,'category',32),
    stock:field(params,'stock',1)==='1',size:field(params,'size',20),sizeSystem:['US','EU','UK','CM','CN'].includes(system)?system:'',
    condition:field(params,'condition',48),minRetail:min,maxRetail:max,page,offset:(page-1)*footwearLibraryPageSize,
  };
}

export function footwearLibraryQuery(filters:ReturnType<typeof parseFootwearLibraryFilters>,page=filters.page) {
  const result=new URLSearchParams();
  const values={q:filters.query,brand:filters.brand,category:filters.category,stock:filters.stock?'1':'',
    size:filters.size,system:filters.sizeSystem,condition:filters.condition,
    min:filters.minRetail===null?'':(filters.minRetail/100).toString(),
    max:filters.maxRetail===null?'':(filters.maxRetail/100).toString(),page:page>1?String(page):'',
  };
  for(const [key,value] of Object.entries(values))if(value)result.set(key,value);
  const query=result.toString();
  return query?'?'+query:'';
}

export const isFootwearLibraryProductId=(value:string)=>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function footwearLibraryReferenceUrl(path:string|null|undefined,storage:string|undefined){
  if(!storage||!path||!/^catalog\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(webp|jpg|jpeg|png)$/i.test(path))return;
  try{
    const origin=new URL(storage);
    if(origin.protocol!=='https:'||origin.username||origin.password)return;
    return sandboxReferenceAsset(path.slice('catalog/'.length),origin.origin)??origin.origin+'/storage/v1/object/public/sneaker-photos/'+path;
  }catch{return;}
}
