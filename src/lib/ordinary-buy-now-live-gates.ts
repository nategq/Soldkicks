// Verification is a pre-launch, webhook-only posture. A contradictory
// production configuration never opens either role.
export function ordinaryLiveRole(env: NodeJS.ProcessEnv): 'seller'|'verify'|null {
  if(env.VERCEL_ENV!=='production')return null;
  const verify=env.ORDINARY_BUY_NOW_LIVE_WEBHOOK_VERIFY_ONLY==='1';
  const seller=env.ORDINARY_BUY_NOW_ENABLED==='live';
  if(verify&&seller)return null;
  if(verify)return env.ORDINARY_BUY_NOW_INTAKE_PAUSED==='1'? 'verify':null;
  return seller?'seller':null;
}

const signingSecretPattern=/^whsec_[a-zA-Z0-9_=-]{16,}$/;
export function ordinaryWebhookSigningSecrets(env: NodeJS.ProcessEnv){
  const connect=env.ORDINARY_BUY_NOW_CONNECT_WEBHOOK_SECRET?.trim()??'';
  const checkout=env.ORDINARY_BUY_NOW_CHECKOUT_WEBHOOK_SECRET?.trim()??'';
  const legacy=[
    env.STRIPE_CONNECT_WEBHOOK_SECRET,env.STRIPE_WEBHOOK_SECRET,
    env.STRIPE_LIVE_CHECKOUT_WEBHOOK_SECRET,env.STRIPE_LIVE_CONNECT_WEBHOOK_SECRET,
  ].map(secret=>secret?.trim());
  if(!signingSecretPattern.test(connect)||!signingSecretPattern.test(checkout)||
    connect===checkout||legacy.includes(connect)||legacy.includes(checkout))return null;
  return {connect,checkout};
}
