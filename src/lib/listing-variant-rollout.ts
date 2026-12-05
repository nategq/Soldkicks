import {productionStorefrontEnabled} from './storefront-production-rollout.mjs';

// All new stock browse and authoring features remain scoped to the exact SoldKicks database and branch.
const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
export function listingVariantSandbox(env:Record<string,string|undefined>=process.env){
  return env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF==='soldkicks-smartscan-autoscan'
    &&env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')===sandbox;
}
export function listingVariantsPreview(env:Record<string,string|undefined>=process.env){
  return listingVariantSandbox(env)&&env.LISTING_VARIANTS_PREVIEW_DISABLED!=='true';
}

// A public stock read is distinct from enabling grouped live checkout or authoring.
export function listingVariantBrowsingEnabled(env:Record<string,string|undefined>=process.env){
  return listingVariantsPreview(env)||(productionStorefrontEnabled(env)&&env.SOLDKICKS_VARIANT_BROWSING==='enabled');
}
