import {productionStorefrontEnabled} from './storefront-production-rollout.mjs';

const sandboxUrl='https://uorfkmptxsgwdkezacyc.supabase.co';

// This application does not activate the variant or payment feature flags.
export function buyerDashboardPreview(env:Record<string,string|undefined>=process.env){
  return productionStorefrontEnabled(env) || (env.VERCEL_ENV==='preview'
    && env.BUYER_DASHBOARD_PREVIEW_DISABLED!=='true'
    && env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')===sandboxUrl);
}
