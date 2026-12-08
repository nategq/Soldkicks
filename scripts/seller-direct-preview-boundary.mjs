// Guard the dedicated Preview before Next compiles or evaluates application routes.
export function assertDirectPreview(env) {
  const singleWinner = env.VERCEL_GIT_COMMIT_REF === 'soldkicks-auction-winner-charge';
  if (!singleWinner && env.VERCEL_GIT_COMMIT_REF !== 'soldkicks-direct-connect-qa') return;
  const safe =
    env.VERCEL_ENV === 'preview' &&
    env.NEXT_PUBLIC_SUPABASE_URL === 'https://uorfkmptxsgwdkezacyc.supabase.co' &&
    env.STRIPE_MODE === 'test' &&
    env.RESEND_API_KEY === 'disabled-soldkicks-direct-qa-no-mail' &&
    Object.keys(env).every((key) => !(
      key.startsWith('STRIPE_LIVE_') && env[key] && !key.endsWith('_PREFLIGHT')
    )) &&
    ['OFFICIAL_CHECKOUT_ENABLED', 'OFFICIAL_LIVE_CHECKOUT_ENABLED', 'LIVE_AUCTION_AUTOPAY_ENABLED']
      .every((key) => !/^(true|enabled|1)$/i.test(env[key] ?? '')) &&
    !/^sk_live_|^rk_live_/.test(env.STRIPE_SECRET_KEY ?? '') &&
    !/^sk_live_|^rk_live_/.test(env.SOLDKICKS_CONNECT_SANDBOX_KEY ?? '');
  if (!safe) throw new Error('Dedicated SoldKicks direct checkout Preview is not isolated.');
  if (env.SOLDKICKS_CONNECT_DIRECT_SANDBOX === 'enabled' &&
      (!/^(?:sk|rk)_test_[A-Za-z0-9]{8,}$/.test(env.SOLDKICKS_CONNECT_SANDBOX_KEY ?? '') ||
       !env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET?.startsWith('whsec_') ||
       !env.SOLDKICKS_CONNECT_SANDBOX_SELLER?.startsWith('acct_') ||
       !env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_BUYER_ID ||
       !env.SUPABASE_SERVICE_ROLE_KEY)) {
    throw new Error('Dedicated SoldKicks direct checkout Preview is missing test configuration.');
  }
  if (singleWinner && env.SOLDKICKS_SINGLE_WINNER_SANDBOX === 'enabled' &&
      (!/^rk_test_[A-Za-z0-9]{8,}$/.test(env.SOLDKICKS_CONNECT_SANDBOX_KEY ?? '') ||
       !/^acct_[A-Za-z0-9]{4,100}$/.test(env.SOLDKICKS_CONNECT_SANDBOX_SELLER ?? '') ||
       !/^(?:sb_secret_|eyJ)/.test(env.SUPABASE_SERVICE_ROLE_KEY ?? '') ||
       !/^whsec_[A-Za-z0-9]{16,}$/.test(env.SOLDKICKS_SINGLE_WINNER_WEBHOOK_SECRET ?? '') ||
       [env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET,env.SOLDKICKS_DIRECT_AUCTION_SANDBOX_WEBHOOK_SECRET]
         .includes(env.SOLDKICKS_SINGLE_WINNER_WEBHOOK_SECRET))) {
    throw new Error('Isolated winner-charge Sandbox needs its own signed webhook.');
  }
  if (env.SOLDKICKS_DIRECT_AUCTION_SANDBOX === 'enabled' &&
      (env.SOLDKICKS_CONNECT_DIRECT_SANDBOX !== 'enabled' ||
       !/^whsec_[A-Za-z0-9]{16,}$/.test(env.SOLDKICKS_DIRECT_AUCTION_SANDBOX_WEBHOOK_SECRET ?? '') ||
       env.SOLDKICKS_DIRECT_AUCTION_SANDBOX_WEBHOOK_SECRET === env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET)) {
    throw new Error('Isolated SoldKicks Sandbox auction needs its own signed webhook.');
  }
}

assertDirectPreview(process.env);
