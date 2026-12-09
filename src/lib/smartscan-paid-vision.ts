import {isIP} from 'node:net';
import sharp from 'sharp';
import {scanClientKey} from './public-smartscan';
import {visionMaxBytes} from './smartscan-vision-policy';

export const paidVisionModel='gemini-3.1-flash-lite';
export const paidVisionConsent='us-adult-business-shoe-only-paid-v1';
export const paidVisionGeneration={maxOutputTokens:384,thinkingConfig:{thinkingLevel:'MINIMAL'}} as const;
export const paidVisionMediaResolution='MEDIA_RESOLUTION_MEDIUM';
export const paidVisionMaxEdge=768;

// These controls are additive to the provider's dedicated-project spend cap.
// A new dated price review is required periodically; do not silently switch models.
export function paidVisionConfig(request:Request,env=process.env,now=Date.now()){
  const url=new URL(request.url);
  const origin='https://soldkicks.com';
  const key=env.SMARTSCAN_PAID_GEMINI_KEY;
  const reviewedUntil=env.SMARTSCAN_PAID_GEMINI_REVIEW_UNTIL??'';
  const expiry=Date.parse(reviewedUntil+'T00:00:00Z');
  if(env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||url.origin!==origin||
    request.headers.get('origin')!==origin||request.headers.get('x-vercel-ip-country')!=='US'||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://aloahvgxogdhyflipppr.supabase.co'||
    env.SMARTSCAN_PAID_GEMINI!=='reviewed-us-seller-pilot-v1'||
    !/^\d{4}-\d{2}-\d{2}$/.test(reviewedUntil)||!Number.isFinite(expiry)||
    expiry<=now||expiry>now+31*86400000||!key||key===env.GEMINI_API_KEY||key===env.SMARTSCAN_PREVIEW_GEMINI_KEY)return null;
  const ip=request.headers.get('x-vercel-forwarded-for')?.trim();
  if(!ip||!isIP(ip))return null;
  return {key,ip};
}

export const paidVisionIpKey=(secret:string,ip:string)=>scanClientKey(secret,'paid-vision:'+ip);
export const paidVisionSessionKey=(secret:string,actor:string,networkKey:string)=>
  scanClientKey(secret,'paid-vision-session:'+actor+':'+networkKey);

// Preserve the offered crop's pixels, strip metadata, and reject non-JPEG or
// oversized/decompression-bomb inputs before any request reaches the provider.
export async function sanitizePaidVisionFrame(frame:string){
  try{
    const source=sharp(Buffer.from(frame,'base64'),{limitInputPixels:paidVisionMaxEdge**2,failOn:'warning'});
    const {format,width,height,pages,orientation}=await source.metadata();
    if(format!=='jpeg'||!width||!height||Math.max(width,height)>paidVisionMaxEdge||
      Math.min(width,height)<48||(pages??1)!==1||![undefined,1].includes(orientation))return null;
    const jpeg=await source.jpeg({quality:80}).toBuffer();
    return jpeg.length<=visionMaxBytes?jpeg.toString('base64'):null;
  }catch{return null;}
}
