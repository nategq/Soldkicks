import {createHmac,timingSafeEqual} from 'node:crypto';
import type {MarketplaceNotice} from './marketplace-notification-policy';

export const storefrontDropMessage='Your sneakers are now live for bidding on SoldKicks!';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function storefrontDropPath(listingId:string,sellerId:string){
  if(!uuid.test(listingId)||!uuid.test(sellerId))throw new Error('Invalid storefront or listing identifier');
  return '/sellers/'+sellerId+'?listing='+listingId;
}

export function storefrontDropNotice(listingId:string,sellerId:string):MarketplaceNotice{
  if(!uuid.test(sellerId))throw new Error('Invalid seller identifier');
  return {userId:sellerId,eventId:listingId,kind:'storefront-scheduled-drop',
    subject:storefrontDropMessage,title:'Your scheduled drop is live',message:storefrontDropMessage,
    href:storefrontDropPath(listingId,sellerId),cta:'View your listing'};
}

export function storefrontDropCronAuthorized(secret:string|undefined,timestamp:string|null,signature:string|null,now:number){
  if(!secret||secret.length<32||!timestamp||!signature||!/^\d{10}$/.test(timestamp)||!/^\p{ASCII_Hex_Digit}{64}$/u.test(signature)
    ||Math.abs(now-Number(timestamp))>60)return false;
  const wanted=createHmac('sha256',secret).update('storefront-drops-v1:'+timestamp,'utf8').digest();
  return timingSafeEqual(Buffer.from(signature,'hex'),wanted);
}
