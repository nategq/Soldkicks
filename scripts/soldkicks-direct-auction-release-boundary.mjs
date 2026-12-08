import {pathToFileURL} from 'node:url';
import {pinnedSoldKicksProductionAdmin} from '../src/lib/soldkicks-admin-access.mjs';
import {hasExactDirectAuctionPilotScope,hasDedicatedDirectAuctionPilotCredentials} from '../src/lib/soldkicks-auction-worker-http.mjs';
import {readLiveAuctionBrowserScope} from '../src/lib/soldkicks-live-direct-auction-browser-scope.mjs';
import {hasLiveWinnerAuthScope} from '../src/lib/soldkicks-live-direct-auction-winner-authentication.mjs';

const productionDb='https://aloahvgxogdhyflipppr.supabase.co';
const productionOrigin='https://soldkicks.com';
const off=value=>value===undefined||value===''||value==='off';
const verifyOrOff=value=>off(value)||value==='verify';

// One exact pilot tuple is permitted. An incomplete tuple, any other seller
// or a shared Stripe-mode change must continue to fail closed.
export function assertDirectAuctionReleaseBoundary(env=process.env){
  const worker=env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE;
  const webhook=env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE;
  if(hasExactDirectAuctionPilotScope(env)){
    if(!hasDedicatedDirectAuctionPilotCredentials(env))throw new Error('SoldKicks auction pilot requires dedicated credentials');
    const browser=readLiveAuctionBrowserScope(env);
    const operatorKey=env.SOLDKICKS_DIRECT_AUCTION_OPERATOR_STRIPE_READ_KEY;
    if(!browser||!hasLiveWinnerAuthScope(env)||pinnedSoldKicksProductionAdmin(env)!==browser.hostId||
      env.SOLDKICKS_DIRECT_AUCTION_PILOT_OPERATOR_REVIEW!=='enabled'||!/^rk_live_[A-Za-z0-9]{16,}$/.test(operatorKey??'')||
      [env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY,
        env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_KEY,env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_READ_KEY].includes(operatorKey)||
      new Set([operatorKey,browser.stripeKey,env.SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH_WRITE_KEY,
        env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY,env.SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY]).size!==5)
      throw new Error('SoldKicks auction pilot requires buyer setup, winner authentication and scoped operator access in the same release');
    return;
  }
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
