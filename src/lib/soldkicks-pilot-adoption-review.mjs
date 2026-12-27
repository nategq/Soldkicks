export const path='/api/stripe/pilot-adoption-review';
export const terms='soldkicks_live_direct_marketplace_v1';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function pilotAdoptionPreviewOrigin(env=process.env){
  if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='soldkicks/pilot-adoption-review'||
    !/^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA??'')||
    env.SOLDKICKS_PILOT_ADOPTION_REVIEW_SHA!==env.VERCEL_GIT_COMMIT_SHA||
    !/^soldkicks-[a-z0-9]{8,12}-extra-a4a9\.vercel\.app$/.test(env.VERCEL_URL??'')||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://uorfkmptxsgwdkezacyc.supabase.co'||
    env.STRIPE_MODE!=='test'||env.SOLDKICKS_PILOT_ADOPTION_REVIEW_PREVIEW!=='enabled')return null;
  return 'https://'+env.VERCEL_URL;
}
const result=(state,status)=>Response.json({state},{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
export function stagedPilotAdoption({env,viewer,mayEnroll,record}={}){
  const origin=pilotAdoptionPreviewOrigin(env);
  return async request=>{
    const unavailable=()=>result('unavailable',404);
    const url=new URL(request.url);
    if(!origin||request.method!=='POST'||url.origin!==origin||url.pathname!==path||url.search||
      request.headers.get('origin')!==origin||![null,'same-origin'].includes(request.headers.get('sec-fetch-site'))||
      !/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??''))return unavailable();
    let consent;
    try{
      const body=request.body?.getReader();
      if(!body)return result('consent_required',400);
      let bytes=0, input=''; const decoder=new TextDecoder('utf-8',{fatal:true});
      try{
        for(;;){const {done,value}=await body.read();if(done)break;
          bytes+=value.byteLength;
          if(bytes>256){await body.cancel();return result('consent_required',400);}
          input+=decoder.decode(value,{stream:true});
        }
        input+=decoder.decode();
      }finally{body.releaseLock();}
      const parsed=JSON.parse(input);if(parsed&&Object.keys(parsed).join(',')==='consent')consent=parsed.consent;
    }catch{return result('consent_required',400);}
    if(consent!==terms)return result('consent_required',400);
    try{
      const user=await viewer();
      if(!uuid.test(user?.id??'')||user?.isAnonymous!==false||user?.emailVerified!==true||
        await mayEnroll(user.id)!==true)return unavailable();
      return await record(user.id,terms)===true?result('review_requested',202):unavailable();
    }catch{return unavailable();}
  };
}
