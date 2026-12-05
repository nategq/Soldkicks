import {productionStorefrontEnabled} from '../src/lib/storefront-production-rollout.mjs';

// Prevent an environment-only cutover of legacy marketplace charging routes.
// Keep this check independent of Official Drops and run it before Stripe preflights.
if (process.env.VERCEL_ENV === 'production' && process.env.STRIPE_MODE !== 'test') {
  throw new Error('SoldKicks production requires STRIPE_MODE=test until the independent seller payout pilot is released. Official Drops uses a separate live route.');
}

if (process.env.VERCEL_ENV === 'production' && process.env.SOLDKICKS_STOREFRONT_ROLLOUT === 'enabled'
    && !productionStorefrontEnabled(process.env)) {
  throw new Error('SoldKicks storefront production rollout requires the original live database and disabled independent payments.');
}
