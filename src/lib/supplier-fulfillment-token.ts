import {createHmac,timingSafeEqual} from 'node:crypto';

export type SupplierFulfillmentScope='seller'|'official';
export const supplierTrackingWindow=35*24*60*60;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

type OrderClaim={orderId:string;actorId:string;scope:SupplierFulfillmentScope;expires:number};

function signature(key:string,payload:string){
  return createHmac('sha256',key).update('soldkicks-supplier-tracking-v1\u0000').update(payload).digest();
}

export function makeSupplierTrackingToken(key:string,claim:Omit<OrderClaim,'expires'>,now:number){
  const payload=[claim.orderId,claim.actorId,claim.scope,String(now+supplierTrackingWindow)].join('.');
  return payload+'.'+signature(key,payload).toString('base64url');
}

export function verifySupplierTrackingToken(key:string,token:string,now:number):OrderClaim|null{
  if(!key||!token||token.length>180)return null;
  const [orderId,actorId,scope,expiry,mac,...extra]=token.split('.');
  if(extra.length||!uuid.test(orderId)||!uuid.test(actorId)||(scope!=='seller'&&scope!=='official')||
    !/^\d{10,11}$/.test(expiry??'')||!/^[A-Za-z0-9_-]{43}$/.test(mac??''))return null;
  const expires=Number(expiry);
  if(expires<=now||expires>now+supplierTrackingWindow)return null;
  const expected=signature(key,[orderId,actorId,scope,expiry].join('.'));
  const actual=Buffer.from(mac,'base64url');
  if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return null;
  return {orderId,actorId,scope,expires};
}
