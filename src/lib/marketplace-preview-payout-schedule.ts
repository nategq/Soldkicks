import type Stripe from 'stripe';
import {hasVerifiedManualPayoutSchedule} from './marketplace-preview-carrier';

type Env=Record<string,string|undefined>;
type ScheduleStripe=Pick<Stripe,'accounts'|'v2'|'balanceSettings'>;
export const confirmSandboxManualSchedule='configure-approved-sandbox-recipient-manual-payouts';

export async function ensurePreviewManualPayoutSchedule({
  env,stripe,platformAccount,approvedDestinations,destination,confirm,
}:{
  env:Env;stripe:ScheduleStripe;platformAccount:string;approvedDestinations:readonly string[];
  destination:string;confirm:string;
}){
  if(env.VERCEL_ENV!=='preview'||env.STRIPE_MODE!=='test'||env.MARKETPLACE_PREVIEW_TRANSFERS!=='enabled'||
    env.MARKETPLACE_PREVIEW_ALLOW_SCHEDULE_CONFIGURATION!=='enabled'||
    confirm!==confirmSandboxManualSchedule||!/^acct_[A-Za-z0-9]+$/.test(destination)||
    destination===platformAccount||!approvedDestinations.includes(destination)){
    throw new Error('Sandbox manual payout provisioning is not authorized');
  }
  const platform=await stripe.accounts.retrieve(null);
  if(platform.id!==platformAccount)throw new Error('Sandbox platform did not match');
  const account=await stripe.v2.core.accounts.retrieve(destination,{include:['configuration.recipient']});
  if(account.id!==destination||account.livemode!==false||account.closed||!account.configuration?.recipient){
    throw new Error('Approved sandbox recipient could not be verified');
  }
  const options={stripeAccount:destination};
  const before=await stripe.balanceSettings.retrieve({},options);
  if(hasVerifiedManualPayoutSchedule(before))return {changed:false,interval:'manual'} as const;
  await stripe.balanceSettings.update({payments:{payouts:{schedule:{interval:'manual'}}}},options);
  const after=await stripe.balanceSettings.retrieve({},options);
  if(!hasVerifiedManualPayoutSchedule(after))throw new Error('Sandbox manual payout schedule could not be verified');
  return {changed:true,interval:'manual'} as const;
}
