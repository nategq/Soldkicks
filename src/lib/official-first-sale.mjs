import {createHash} from 'node:crypto';

export const officialFirstSaleListing='2c46d06b-0c99-4342-9e04-8e4aa0de21a1';
export const officialFirstSaleCents=4900;
const text=(v)=>typeof v==='string'?v.trim():'';
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const boroughs=new Set(['MANHATTAN','BRONX','BROOKLYN','QUEENS','STATEN ISLAND']);
export function officialFirstSaleConfigured(env){
  return env.OFFICIAL_FIRST_SALE_TAX_CLEARANCE==='verified_nyc_total_4900'&&
    uuid.test(env.OFFICIAL_FIRST_SALE_BUYER_ID??'')&&Boolean(readVerifiedShipping(env));
}
function readVerifiedShipping(env){
  try{
    const p=JSON.parse(env.OFFICIAL_FIRST_SALE_VERIFIED_ADDRESS??'null');
    // Only a separately verified delivery address may be provisioned, never request JSON.
    if(!p||!boroughs.has(text(p.borough).toUpperCase())||!text(p.name)||
      !text(p.line1)||!text(p.city)||p.state!=='NY'||p.country!=='US'||!/^\d{5}(-\d{4})?$/.test(p.postal_code))return null;
    if(!/^\d{5}$/.test(p.nyc_verified_zip)||p.postal_code.slice(0,5)!==p.nyc_verified_zip)return null;
    return {name:text(p.name),address:{line1:text(p.line1),line2:text(p.line2)||undefined,city:text(p.city),state:'NY',postal_code:p.postal_code,country:'US'}};
  }catch{return null;}
}
export function officialFirstSaleShipping(env,{listingId,buyerId,item}){
  if(!officialFirstSaleConfigured(env)||listingId!==officialFirstSaleListing||buyerId!==env.OFFICIAL_FIRST_SALE_BUYER_ID||
    item?.is_official!==true||item.listing_type!=='buy_now'||item.style_code_sku!=='KI6822'||
    item.price_cents!==officialFirstSaleCents||item.status!=='active'||item.is_dropship===true)return null;
  return readVerifiedShipping(env);
}
export function officialFirstSaleShippingDigest(shipping){
  const a=shipping?.address;
  if(!a)return null;
  const v=[shipping.name,a.line1,a.line2,a.city,a.state,a.postal_code,a.country].map(x=>text(x));
  if(!v[0]||!v[1]||!v[3]||v[4]!=='NY'||!v[5]||v[6]!=='US')return null;
  return createHash('sha256').update(JSON.stringify(v)).digest('hex');
}

export function officialFirstSaleCardOnly(methods){
  return Array.isArray(methods)&&methods.length===1&&methods[0]==='card';
}
