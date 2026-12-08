import {pathToFileURL} from 'node:url';

// The draft has neither its reviewed hosted Sandbox composition nor its
// canonical public buyer routes yet. Production must not silently open money
// movement by adding an environment variable to the unchanged build.
export function assertDirectAuctionReleaseBoundary(env=process.env){
  if(env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='live'||
    env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY==='approved'||
    env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE==='drain'){
    throw new Error('SoldKicks direct auction release is not ready for live payment or webhook activation');
  }
  if(env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='verify'){
    if(env.VERCEL_ENV!=='production'||env.NEXT_PUBLIC_SUPABASE_URL!=='https://aloahvgxogdhyflipppr.supabase.co')
      throw new Error('SoldKicks auction verification is production read-only, not a Preview payment lane');
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  assertDirectAuctionReleaseBoundary();
