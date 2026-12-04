type Environment=Record<string,string|undefined>;

export function stripeApiKey(env:Environment) {
  const live=env.STRIPE_MODE==='live';
  const key=(live?env.STRIPE_LIVE_SECRET_KEY:env.STRIPE_SECRET_KEY)?.trim();
  if(!key?.startsWith(live?'sk_live_':'sk_test_')) throw new Error('Stripe key does not match the configured mode');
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
