type Environment=Record<string,string|undefined>;

export function stripeApiKey(env:Environment,live=env.STRIPE_MODE==='live') {
  const key=(live?env.STRIPE_LIVE_SECRET_KEY:env.STRIPE_SECRET_KEY)?.trim();
  const valid=live ? key?.startsWith('rk_live_') || key?.startsWith('sk_live_') : key?.startsWith('sk_test_');
  if(!key || !valid) throw new Error('Stripe key does not match the configured mode');
  return key;
}

export function stripeWebhookSecrets(env:Environment) {
  return [
    {live:false,connect:false,secret:env.STRIPE_WEBHOOK_SECRET?.trim()},
    {live:false,connect:true,secret:env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim()},
    ...(env.VERCEL_ENV==='production' ? [
      {live:true,connect:false,secret:env.STRIPE_LIVE_CHECKOUT_WEBHOOK_SECRET?.trim()},
      {live:true,connect:true,secret:env.STRIPE_LIVE_CONNECT_WEBHOOK_SECRET?.trim()},
    ] : []),
  ];
}

// Only call after the webhook has verified the endpoint signature and event scope.
export function isLiveSellerStatusEvent(env:Environment,event:{
  livemode:boolean; type:string; account?:string|null; data:{object:unknown};
}) {
  const object=event.data.object;
  return env.VERCEL_ENV==='production' && event.livemode && event.type==='account.updated' &&
    Boolean(event.account) && typeof object==='object' && object!==null &&
    'id' in object && object.id===event.account;
}
