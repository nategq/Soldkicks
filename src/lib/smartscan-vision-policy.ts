// Preview-only until the public provider terms and privacy review are signed off.
// Never reuse the authenticated seller key or enable billing to make this available.
export function guestVisionEnabled(request:Request){
  return process.env.VERCEL_ENV==='preview'
    && process.env.NEXT_PUBLIC_SUPABASE_URL==='https://uorfkmptxsgwdkezacyc.supabase.co'
    && process.env.SMARTSCAN_VISION_US_ADULT_PILOT==='verified-free'
    && request.headers.get('x-vercel-ip-country')==='US'
    && Boolean(process.env.SMARTSCAN_PREVIEW_GEMINI_KEY);
}
export const visionModels=['gemini-3.5-flash-lite','gemini-3.1-flash-lite'] as const;
export const visionMaxBytes=240*1024;
export function validVisionFrame(data:string){
  const file=Buffer.from(data,'base64');
  return file.length>=128&&file.length<=visionMaxBytes&&file.toString('base64')===data
    && file[0]===255&&file[1]===216&&file[2]===255&&file.at(-2)===255&&file.at(-1)===217;
}
