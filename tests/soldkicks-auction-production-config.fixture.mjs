import {createHmac} from 'node:crypto';
import {pilotSellerAccount,pilotSellerProfile} from '../src/lib/soldkicks-auction-worker-http.mjs';

export function schedulerHeaders(secret,timestamp=String(Math.floor(Date.now()/1000))){
  return {
    'x-soldkicks-auction-time':timestamp,
    'x-soldkicks-auction-signature':createHmac('sha256',secret).update('soldkicks-auction-dispatch-v2:HEAD:/api/internal/auction-worker:'+timestamp).digest('hex'),
  };
}
export const activePilot={
  VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  NEXT_PUBLIC_APP_URL:'https://soldkicks.com',STRIPE_MODE:'test',
  SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT:pilotSellerAccount,
  SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE:pilotSellerProfile,
  SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'live',SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'drain',
  SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved',
  SOLDKICKS_DIRECT_AUCTION_BROWSER_MODE:'pilot',
  SOLDKICKS_DIRECT_AUCTION_BROADCAST_HOST_PROFILE:'f15640dd-29a2-41d7-b095-53af68694072',
  SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:'f15640dd-29a2-41d7-b095-53af68694072',
  SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH:'enabled',
  SOLDKICKS_DIRECT_AUCTION_PILOT_OPERATOR_REVIEW:'enabled',
  SOLDKICKS_DIRECT_AUCTION_BUYER_STRIPE_KEY:['rk','live','FixtureBuyerNeverUsableThisIsSynthetic'].join('_'),
  SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH_WRITE_KEY:['rk','live','FixtureWinnerAuthNeverUsableThisIsSynthetic'].join('_'),
  SOLDKICKS_DIRECT_AUCTION_OPERATOR_STRIPE_READ_KEY:['rk','live','FixtureOperatorNeverUsableThisIsSynthetic'].join('_'),
  SOLDKICKS_DIRECT_AUCTION_LIVE_PUBLISHABLE_KEY:['pk','live','FixturePublishableNeverUsableSynthetic'].join('_'),
  SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET:'FixtureOnlySecretFixtureOnlySecret',
  SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET:'FixtureOnlyCronBearerFixtureOnlyCronBearer',
  SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY:['rk','live','FixtureWriterNeverUsableThisIsSynthetic'].join('_'),
  SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY:['rk','live','FixtureReaderNeverUsableThisIsSynthetic'].join('_'),
  SOLDKICKS_DIRECT_AUCTION_WEBHOOK_SECRET:['whsec','FixtureSecretNeverUsableThisIsSynthetic'].join('_'),
};
