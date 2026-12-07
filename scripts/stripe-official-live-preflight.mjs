import {pathToFileURL} from 'node:url';
import Stripe from 'stripe';

const SOLDKICKS_PLATFORM='acct_1UhWcfL3kS8Xmdg8';

// A build verifies the account, not a payment flow. Official checkout remains
// on its existing runtime route, with the separate webhook configuration.
export async function verifyOfficialPlatform(env,readPlatform){
  if(env.VERCEL_ENV!=='production'||env.OFFICIAL_LIVE_CHECKOUT_ENABLED!=='true')return 'not-requested';
  const key=env.STRIPE_LIVE_SECRET_KEY?.trim();
  if(env.STRIPE_MODE!=='test'||env.LIVE_AUCTION_AUTOPAY_ENABLED==='true'||
      !/^(?:rk|sk)_live_[A-Za-z0-9]+$/.test(key??'')||
      !env.STRIPE_LIVE_CHECKOUT_WEBHOOK_SECRET?.trim().startsWith('whsec_'))throw new Error('verify-config');
  let platform;
  try{platform=await readPlatform(key);}
  catch{throw new Error('verify-platform-read');}
  if(platform?.id!==SOLDKICKS_PLATFORM||platform.livemode===false||
      platform.charges_enabled!==true||platform.payouts_enabled!==true)throw new Error('verify-platform');
  return 'platform-only';
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const result=await verifyOfficialPlatform(process.env,key=>
      new Stripe(key,{timeout:12_000,maxNetworkRetries:0}).accounts.retrieve());
    if(result==='platform-only')console.log('SoldKicks Official read-only Stripe preflight passed: platform account only; live checkout and payout delivery were not tested.');
  }catch(error){
    const stage=['verify-config','verify-platform-read','verify-platform'].includes(error?.message)?error.message:'unknown';
    console.error('SoldKicks Official Stripe preflight failed:',stage);
    process.exitCode=1;
  }
}
