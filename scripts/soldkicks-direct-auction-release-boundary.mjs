import {pathToFileURL} from 'node:url';

const productionDb='https://aloahvgxogdhyflipppr.supabase.co';
const productionOrigin='https://soldkicks.com';
const off=value=>value===undefined||value===''||value==='off';
const verifyOrOff=value=>off(value)||value==='verify';

// Read-only production diagnostics are allowed. Any payment, terminal drain or
// unknown setting requires a separate reviewed release, not a config change.
export function assertDirectAuctionReleaseBoundary(env=process.env){
  const worker=env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE;
  const webhook=env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE;
  if(!verifyOrOff(worker)||!verifyOrOff(webhook)||!off(env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY))
    throw new Error('SoldKicks direct auction release is not ready for live payment or webhook activation');
  if(worker==='verify'||webhook==='verify'){
    if(env.VERCEL_ENV!=='production'||env.NEXT_PUBLIC_SUPABASE_URL!==productionDb||
       (webhook==='verify'&&(env.NEXT_PUBLIC_APP_URL!==productionOrigin||env.STRIPE_MODE!=='test')))
      throw new Error('SoldKicks auction verification is production read-only, not a Preview payment lane');
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  assertDirectAuctionReleaseBoundary();
