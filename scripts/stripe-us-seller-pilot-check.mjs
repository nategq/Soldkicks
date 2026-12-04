import Stripe from 'stripe';
import {stripeApiKey} from '../src/lib/stripe-environment.ts';
import {checkPilotStripeRecipient} from '../src/lib/us-seller-pilot-readiness.ts';

try {
  const stripe = new Stripe(stripeApiKey(process.env, true), {timeout: 12000, maxNetworkRetries: 1});
  const result = await checkPilotStripeRecipient({
    platform: () => stripe.accounts.retrieve(),
    connectedAccounts: () => stripe.accounts.list({limit: 100}),
    payoutSettings: stripeAccount => stripe.balanceSettings.retrieve({}, {stripeAccount}),
  }, process.env.SOLDKICKS_STRIPE_PLATFORM_ACCOUNT?.trim() ?? '', process.env.SOLDKICKS_PILOT_SELLER_ACCOUNT?.trim() ?? '');
  console.log('SoldKicks pilot recipient check:', result);
  if (result !== 'recipient_verified') process.exitCode = 1;
} catch {
  console.error('SoldKicks pilot recipient check could not verify live Stripe access and payout settings.');
  process.exitCode = 1;
}
