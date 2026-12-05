import {productionStorefrontEnabled} from './storefront-production-rollout.mjs';
const testProject='https://uorfkmptxsgwdkezacyc.supabase.co';
export const footwearLibraryPath='/footwear-library';
export function footwearLibraryPreview(env:Record<string,string|undefined>=process.env){
  return env.VERCEL_ENV==='preview'
    && env.FOOTWEAR_LIBRARY_PREVIEW_DISABLED!=='true'
    && env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')===testProject;
}
export function footwearLibraryEnabled(env:Record<string,string|undefined>=process.env){
  return footwearLibraryPreview(env)||productionStorefrontEnabled(env);
}
export function footwearLibrarySuggestionsEnabled(env:Record<string,string|undefined>=process.env){
  return footwearLibraryPreview(env)||(productionStorefrontEnabled(env)&&env.SOLDKICKS_LIBRARY_SUGGESTIONS==='enabled');
}
export function footwearLibraryIndexable(env:Record<string,string|undefined>=process.env){
  return productionStorefrontEnabled(env)&&env.SOLDKICKS_LIBRARY_INDEXING==='enabled';
}
