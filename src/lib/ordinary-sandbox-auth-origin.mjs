// Read trusted server deployment metadata. Never trust Host or an arbitrary redirect parameter.
const hostPattern=/^soldkicks-[a-z0-9]{8,12}-extra-a4a9\.vercel\.app$/;
const branch='soldkicks-ordinary-sandbox-enrollment';
const sandboxDatabase='https://uorfkmptxsgwdkezacyc.supabase.co';
export function ordinarySandboxAuthOrigin(request,env=process.env) {
 if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!==branch)return undefined;
 if(env.VERCEL_GIT_REPO_OWNER!=='nategq'||env.VERCEL_GIT_REPO_SLUG?.toLowerCase()!=='soldkicks'||
    !/^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA??'')||env.SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_SHA!==env.VERCEL_GIT_COMMIT_SHA||
    env.NEXT_PUBLIC_SUPABASE_URL!==sandboxDatabase||env.STRIPE_MODE!=='test'||!hostPattern.test(env.VERCEL_URL??''))
  return null;
 const expected='https://'+env.VERCEL_URL;
 const url=new URL(request.url), asserted=request.headers.get('origin');
 if(url.origin!==expected||!['/auth/callback','/auth/email'].includes(url.pathname)||
    (request.method==='POST'||asserted!==null)&&asserted!==expected)return null;
 return expected;
}
