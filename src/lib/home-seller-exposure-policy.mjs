import {createHmac,timingSafeEqual} from 'node:crypto';

export const exposureKinds=['impression','listing_click','storefront_visit'];
export const exposureUuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const tokenTtlSeconds=12*60*60;
export const visibleFraction=0.5;
export const dwellMilliseconds=1000;
export const storageVersion='sk-home-exposure-v1';

const mac=(key,payload)=>createHmac('sha256',key).update(payload).digest('base64url');
const matches=(a,b)=>a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function issueExposureToken(listingId,sellerId,key,now=Date.now()){
 if(!exposureUuid.test(listingId??'')||!exposureUuid.test(sellerId??'')||typeof key!=='string'||key.length<32)return null;
 const body=Buffer.from(JSON.stringify([listingId,sellerId,Math.floor(now/1000)+tokenTtlSeconds])).toString('base64url');
 return body+'.'+mac(key,'home-seller-token-v1:'+body);
}
export function decodeExposureToken(raw,key,now=Date.now()){
 if(typeof raw!=='string'||raw.length>200||typeof key!=='string'||key.length<32||!/^[-\w]+\.[-\w]{43}$/.test(raw))return null;
 const [body,signature]=raw.split('.');
 try{
  if(!matches(signature,mac(key,'home-seller-token-v1:'+body)))return null;
  const [listingId,sellerId,expires]=JSON.parse(Buffer.from(body,'base64url').toString());
  const current=Math.floor(now/1000);
  if(!exposureUuid.test(listingId??'')||!exposureUuid.test(sellerId??'')||!Number.isSafeInteger(expires)||
    expires<=current||expires-current>tokenTtlSeconds)return null;
  return {listingId,sellerId};
 }catch{return null;}
}
export function dailyExposureVisitor(id,key,day){
 if(!exposureUuid.test(id??'')||!/^\d{4}-\d{2}-\d{2}$/.test(day))return null;
 return mac(key,'home-seller-dedup-v1:'+day+':'+id);
}
export function telemetryAllowed(headers){
 const ua=headers.get('user-agent')??'';
 return headers.get('dnt')!=='1'&&headers.get('sec-gpc')!=='1'&&
  !['prefetch','prerender'].some(value=>(headers.get('sec-purpose')??headers.get('purpose')??'').includes(value))&&
  headers.get('sec-fetch-site')==='same-origin'&&Boolean(ua)&&!/(?:bot|crawl|spider|slurp|preview|headless|curl|wget|python-requests|go-http-client)/i.test(ua);
}
