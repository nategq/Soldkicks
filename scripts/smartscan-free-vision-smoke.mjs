// Operator-only, exact-branch Sandbox smoke. Do not enable public Gemini here.
// One licensed boot crop, no browsing, tools, retries, or customer footage.
import {createHmac} from 'node:crypto';
const env=process.env;
if(env.SMARTSCAN_GEMINI_OPERATOR_SMOKE==='verified-free-one-shot'){
  const stop=reason=>{throw new Error('SmartScan Gemini smoke stopped: '+reason);};
  const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
  if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='soldkicks-smartscan-autoscan'||
     env.NEXT_PUBLIC_SUPABASE_URL!==sandbox||env.SMARTSCAN_VISION_US_ADULT_PILOT||env.STRIPE_MODE!=='test')
    stop('expected the isolated scanner Preview with public Gemini disabled');
  const key=env.SMARTSCAN_PREVIEW_GEMINI_KEY;
  const supabase=env.SUPABASE_SERVICE_ROLE_KEY;
  if(!key||!supabase||key===env.GEMINI_API_KEY)stop('dedicated Sandbox credentials are unavailable');

  const image=await fetch(sandbox+'/storage/v1/object/public/sneaker-photos/catalog/BLUNDSTONE-990-0-shoe.jpg',
    {redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!image.ok||!image.headers.get('content-type')?.includes('image/jpeg'))stop('licensed test reference unavailable');
  const bytes=Buffer.from(await image.arrayBuffer());
  if(bytes.length<128||bytes.length>240*1024||bytes[0]!==255||bytes[1]!==216)stop('invalid test reference');
  const sign=identity=>createHmac('sha256',supabase).update(identity).digest('base64url');
  const permit=await fetch(sandbox+'/rest/v1/rpc/public_smartscan_vision_admit',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{apikey:supabase,...(supabase.startsWith('eyJ')?{authorization:'Bearer '+supabase}:{}),'content-type':'application/json'},
    body:JSON.stringify({p_session:'56a11dc5-b1a9-4f9b-85c7-7a9bf89b6cce',
      p_client:sign('operator-gemini-smoke-dec5'),p_frame:sign(bytes)}),
  });
  if(!permit.ok)stop('quota reservation failed; Google was not contacted');
  if(await permit.json()===true){
    const model='gemini-3.5-flash-lite';
    const call=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(18000),
      headers:{'x-goog-api-key':key,'content-type':'application/json'},
      body:JSON.stringify({contents:[{parts:[
        {text:'Identify this footwear. Give brand and footwear type. Only include a model if you can identify it from the image. No authenticity or price claims.'},
        {inlineData:{mimeType:'image/jpeg',data:bytes.toString('base64')}},
      ]}],generationConfig:{maxOutputTokens:180}}),
    });
    if(!call.ok){
      console.log('SMOKE Google Gemini free-project API returned HTTP '+call.status+' on one authorized call; no retries.');
    }else{
      const response=await call.json();
      const output=(response.candidates?.[0]?.content?.parts??[]).filter(p=>!p.thought).map(p=>p.text??'').join(' ');
      console.log('SMOKE Google Gemini '+model+' returned an actual image response; recognizedBoot='+/\bboots?\b/i.test(output)+
        '; recognizedBlundstone='+/\bBlundstone\b/i.test(output)+'. Public Gemini remains disabled.');
    }
  }else console.log('SMOKE Google Gemini one-shot already used or quota exhausted; no request sent.');
}
