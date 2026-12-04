import {runModerationNoticeWorker} from '@/lib/moderation-notice-worker';
import {runStorefrontDropWorker} from '@/lib/storefront-drop-worker';
import {storefrontDropCronAuthorized} from '@/lib/storefront-drop-policy';

export const dynamic='force-dynamic';
export const maxDuration=60;
const headers={'Cache-Control':'no-store'};
export async function GET(request:Request){
  const secret=process.env.STOREFRONT_DROPS_CRON_SECRET;
  if(process.env.VERCEL_ENV!=='production'||!secret||secret.length<32)return new Response(null,{status:404,headers});
  if(!storefrontDropCronAuthorized(secret,request.headers.get('x-soldkicks-preview-time'),
    request.headers.get('x-soldkicks-preview-signature'),Math.floor(Date.now()/1000)))return new Response(null,{status:401,headers});
  try{
    const [drops,moderation]=await Promise.all([runStorefrontDropWorker(),runModerationNoticeWorker().catch(()=>{
      console.error('Moderation notice worker did not finish');
      return {unavailable:true};
    })]);
    return Response.json({...drops,moderation},{headers});
  }
  catch{return new Response(null,{status:503,headers});}
}
