type Env=NodeJS.ProcessEnv;
export function ordinaryBuyNowCapRehearsal(env:Env=process.env){
  return env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF==='soldkicks/ordinary-buyer-order-status-review'&&
    env.NEXT_PUBLIC_SUPABASE_URL==='https://uorfkmptxsgwdkezacyc.supabase.co'&&
    env.ORDINARY_BUY_NOW_ENABLED==='sandbox'&&env.ORDINARY_BUY_NOW_BETA_CAPS_REHEARSAL==='1';
}
