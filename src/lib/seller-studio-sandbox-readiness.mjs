import {directSandboxStripeScope} from './seller-direct-sandbox.mjs';

// This selector never changes existing account associations. Once on the
// exact QA Preview branch, missing or mismatched QA scope must fail closed,
// not fall back to the normal key. Payment/webhook flags do not open this read.
export function sellerStudioReadinessScope(env,linkedAccount){
  if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='soldkicks-auction-winner-charge')
    return 'standard';
  return directSandboxStripeScope(env)&&env.LIVE_AUCTION_AUTOPAY_ENABLED!=='true'&&
    linkedAccount===env.SOLDKICKS_CONNECT_SANDBOX_SELLER?'sandbox':'unavailable';
}

export function sandboxSellerReadDiagnostic(error){
  if(error?.statusCode===401||error?.statusCode===403)return 'access_denied';
  if(error?.statusCode===404)return 'account_unavailable';
  return 'read_failed';
}
