import {readMultiSellerSandboxGeneratedOrigin} from './soldkicks-multi-seller-auction-sandbox-origin.mjs';

// Only a signed Supabase magic-link flow may use the exact generated test
// origin instead of the unrelated shared Preview configuration.
export function qaMagicLinkOrigin(env,requestOrigin,type){
  const sandboxOrigin=readMultiSellerSandboxGeneratedOrigin(env);
  return type==='magiclink'&&sandboxOrigin===requestOrigin&&sandboxOrigin?sandboxOrigin:null;
}
