import {createHmac,timingSafeEqual} from 'node:crypto';
import {runStorefrontSettlement,storefrontSettlementEnabled} from '@/lib/storefront-settlement';

export const maxDuration=60;
export async function GET(request:Request){
  const secret=process.env.CONNECT_PREVIEW_CRON_SECRET;
  if(!secret||!storefrontSettlementEnabled())return new Response(null,{status:404});
  const timestamp=request.headers.get('x-soldkicks-preview-time')??'';
  const signature=request.headers.get('x-soldkicks-preview-signature')??'';
  if(!/^\d{10}$/.test(timestamp)||!/^\p{ASCII_Hex_Digit}{64}$/u.test(signature)||
     Math.abs(Math.floor(Date.now()/1000)-Number(timestamp))>60)return new Response(null,{status:401});
  const wanted=createHmac('sha256',secret).update('storefront-settlement-v1:'+timestamp,'utf8').digest();
  if(!timingSafeEqual(Buffer.from(signature,'hex'),wanted))return new Response(null,{status:401});
  try{return Response.json(await runStorefrontSettlement());}
  catch{return new Response(null,{status:503});}
}
