// Do not expose an unfinished catalog or migrate production via feature-flag drift.
const testProject='https://uorfkmptxsgwdkezacyc.supabase.co';
export const footwearLibraryPath='/footwear-library';
export function footwearLibraryEnabled(env:Record<string,string|undefined>=process.env){
  return env.VERCEL_ENV==='preview'
    && env.FOOTWEAR_LIBRARY_PREVIEW_DISABLED!=='true'
    && env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')===testProject;
}
export function footwearLibraryIndexable(){
  // Production indexing requires the separately approved application and schema rollout.
  return false;
}
