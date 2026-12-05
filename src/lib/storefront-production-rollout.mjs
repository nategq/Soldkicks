// Opt in only after the approved additive storefront migration and smoke checks.
// Never let a Preview or an application attached to a different database opt in.
const productionDatabase = 'https://aloahvgxogdhyflipppr.supabase.co';
/** @param {Readonly<Record<string, string | undefined>>} env */
export function productionStorefrontEnabled(env = process.env) {
  return env.VERCEL_ENV === 'production'
    && env.SOLDKICKS_STOREFRONT_ROLLOUT === 'enabled'
    && env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') === productionDatabase
    && env.STRIPE_MODE === 'test'
    && env.LIVE_AUCTION_AUTOPAY_ENABLED !== 'true';
}
