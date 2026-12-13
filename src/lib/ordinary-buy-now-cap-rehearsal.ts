type Env=NodeJS.ProcessEnv;
const existingPreviewBranch='soldkicks/ordinary-production-review';

export function ordinaryBuyNowCapRehearsal(env:Env=process.env){
  if(env.VERCEL_ENV!=='preview'||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://uorfkmptxsgwdkezacyc.supabase.co'||
    env.ORDINARY_BUY_NOW_ENABLED!=='sandbox'||env.ORDINARY_BUY_NOW_BETA_CAPS_REHEARSAL!=='1')return false;
  if(env.VERCEL_GIT_COMMIT_REF==='soldkicks/ordinary-buyer-order-status-review')return true;
  const pin=env.ORDINARY_BUY_NOW_BETA_CAPS_EXISTING_PREVIEW_SHA??'';
  return env.VERCEL_GIT_COMMIT_REF===existingPreviewBranch&&env.VERCEL_TARGET_ENV==='preview'&&
    env.VERCEL_PROJECT_ID==='prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx'&&env.STRIPE_MODE==='test'&&
    /^[a-f0-9]{40}$/.test(pin)&&pin===env.VERCEL_GIT_COMMIT_SHA&&
    /^soldkicks-[a-z0-9]{8,12}-extra-a4a9\.vercel\.app$/.test(env.VERCEL_URL??'')&&
    /^[rs]k_test_[A-Za-z0-9]{16,}$/.test(env.ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY??'')&&
    env.ORDINARY_BUY_NOW_LIVE_WEBHOOK_VERIFY_ONLY!=='1'&&env.ORDINARY_BUY_NOW_ONBOARDING_ONLY!=='1';
}

export function ordinaryBuyNowExistingPreviewCapsMisconfigured(env:Env=process.env){
  return env.VERCEL_GIT_COMMIT_REF===existingPreviewBranch&&
    (env.ORDINARY_BUY_NOW_BETA_CAPS_REHEARSAL!==undefined||
      env.ORDINARY_BUY_NOW_BETA_CAPS_EXISTING_PREVIEW_SHA!==undefined)&&!ordinaryBuyNowCapRehearsal(env);
}
