import 'server-only';
import {moneyCents,normalizeSupplierSize,photoUrl,supplierVariant,type SupplierVariant} from './supplier-catalog';
import {RequestError} from './server';

export type ProviderInput={
  provider:'printful'|'cj';token:string;sourceId:string;storeId?:string;
  category:'sneakers'|'streetwear';shippingCents:number;shipMin:number;shipMax:number;sizeSystem?:'US'|'EU';
};
type RecordLike=Record<string,unknown>;
const obj=(value:unknown):RecordLike=>value&&typeof value==='object'&&!Array.isArray(value)?value as RecordLike:{};
const list=(value:unknown)=>Array.isArray(value)?value:[];
const suggested=(price:unknown,cost:number)=>{const value=moneyCents(price);return value>=500 ? value : Math.max(500,cost*2);};
const str=(value:unknown)=>typeof value==='string'||typeof value==='number'?String(value).trim():'';
async function providerGet(url:string,headers:Record<string,string>){
  let response:Response;
  try {
    response=await fetch(url,{headers,signal:AbortSignal.timeout(4500),redirect:'error',cache:'no-store'});
  }catch{throw new RequestError('Could not connect to the supplier. Try again later.',502);}
  if(response.status===401||response.status===403)throw new RequestError('The supplier rejected this token or store ID.',409);
  if(response.status===429)throw new RequestError('The supplier is rate limiting catalog lookups. Try later.',429);
  if(!response.ok||!response.body)throw new RequestError('Supplier product not found or unavailable.',409);
  const reader=response.body.getReader();
  const decoder=new TextDecoder();
  let data='',read=0;
  try{
    for(;;){const item=await reader.read();if(item.done)break;read+=item.value.length;
      if(read>1_000_000){await reader.cancel();throw new Error('Catalog response too large');}
      data+=decoder.decode(item.value,{stream:true});}
    return obj(JSON.parse(data+decoder.decode()));
  }catch{throw new RequestError('Could not read a valid supplier response.',502);}
  finally{reader.releaseLock();}
}
function images(...values:unknown[]){
  return [...new Set(values.map(str).filter(photoUrl))].slice(0,8);
}
function fitSize(raw:string,input:ProviderInput){
  if(input.category==='streetwear')return raw.split(/\s*[-,|/]\s*/).find(s=>/^(?:[2-9]?X{0,3}[SML]|XXS|OS|One Size|\d{1,2})$/i.test(s))??raw;
  const options=[raw,...raw.split(/\s*[-,|/]\s*/)];
  for(const option of options){
    const size=normalizeSupplierSize(option,input.category);
    if(size)return size;
  }
  if(input.sizeSystem){
    for(const option of options){
      const size=normalizeSupplierSize(input.sizeSystem+' '+option,input.category);
      if(size)return size;
    }
  }
  return '';
}
export async function fetchSupplierVariants(input:ProviderInput){
  const rows:SupplierVariant[]=[];
  const add=(candidate:RecordLike)=>{
    const checked=supplierVariant.safeParse({...candidate,category:input.category,shipping_cents:input.shippingCents,
      shipping_min_days:input.shipMin,shipping_max_days:input.shipMax});
    if(checked.success)rows.push(checked.data);
  };
  if(input.provider==='cj'){
    const base='https://developers.cjdropshipping.com/api2.0/v1/product/';
    const id=encodeURIComponent(input.sourceId);
    const headers={'CJ-Access-Token':input.token,Accept:'application/json'};
    const [product,variants]=await Promise.all([providerGet(base+'query?pid='+id,headers),providerGet(base+'variant/query?pid='+id,headers)]);
    const details=obj(product.data);
    for(const raw of list(variants.data).slice(0,100)){
      const variant=obj(raw);
      const vid=str(variant.vid);
      if(!vid)continue;
      const cost=moneyCents(variant.variantSellPrice);
      add({source_id:input.sourceId+':'+vid,title:str(details.productNameEn||variant.variantNameEn).slice(0,100),
        brand:str(details.brandName||'CJ Catalog').slice(0,64),sku:str(variant.variantSku),size:fitSize(str(variant.variantKey),input),
        photos:images(variant.variantImage,details.productImage,...list(details.productImageSet)),
        cost_cents:cost,retail_cents:suggested(variant.variantSugSellPrice,cost),
      });
    }
  }else{
    if(!/^\d{1,20}$/.test(input.sourceId))throw new RequestError('Use the numeric Printful sync product ID.',400);
    const headers={Authorization:'Bearer '+input.token,Accept:'application/json',...(input.storeId?{'X-PF-Store-Id':input.storeId}:{})};
    const detail=await providerGet('https://api.printful.com/store/products/'+input.sourceId,headers);
    const result=obj(detail.result);
    const product=obj(result.sync_product);
    const candidates=list(result.sync_variants).map(obj).filter(v=>v.synced===true&&/^\d{1,20}$/.test(str(v.variant_id))).slice(0,20);
    for(let i=0;i<candidates.length;i+=5){
      await Promise.all(candidates.slice(i,i+5).map(async row=>{
        const catalog=await providerGet('https://api.printful.com/products/variant/'+str(row.variant_id),headers);
        const data=obj(catalog.result);
        const variant=obj(data.variant);
        const variantId=str(row.id);
        if(!variantId||!variant.id)return;
        // SoldKicks is USD-only. Never reuse a non-USD retail or cost as dollars.
        if([row.currency,variant.currency].some(value=>str(value)&&str(value).toUpperCase()!=='USD'))return;
        const sourceSku=str(row.sku||row.external_id);
        const sku=/^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$/.test(sourceSku)?sourceSku:('PF-'+variantId).slice(0,64);
        const cost=moneyCents(variant.price);
        add({source_id:input.sourceId+':'+variantId,title:str(product.name||row.name).slice(0,100),
          brand:str(obj(data.product).brand||'Printful Catalog').slice(0,64),sku,
          size:fitSize(str(row.size||variant.size),input),photos:images(...list(row.files).map(file=>obj(file).preview_url),product.thumbnail_url),
          cost_cents:cost,retail_cents:suggested(row.retail_price,cost),
          stock:variant.in_stock===false?0:null,
        });
      }));
    }
  }
  if(!rows.length)throw new RequestError('No supported variants found. Check sizing, prices and product photos, or use CSV.',409);
  return rows;
}
