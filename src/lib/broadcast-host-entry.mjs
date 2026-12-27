// Host-entry decision for the live studio / room / camera-token paths.
// While the public gate is closed (the default) entry stays on the legacy
// pilot-pinned path, unchanged. Once the owner opens the public gate -- or
// pulls the emergency stop -- pilot pinning no longer decides entry:
// broadcastEligibility does, for every seller equally. The emergency stop
// therefore also stops pilot hosts from starting new broadcasts.
//
// Plain .mjs (like the other browser-entry helpers) so route modules that
// node tests import directly can resolve it without the @/ alias.
import {
  broadcastEligibility, broadcastEmergencyStop, publicSellerBroadcastEnabled,
} from './public-broadcast-policy.ts';

export function publicBroadcastEntryActive(env) {
  return publicSellerBroadcastEnabled(env) || broadcastEmergencyStop(env);
}

export function broadcastHostEntry(env, seller) {
  if (!publicSellerBroadcastEnabled(env) && !broadcastEmergencyStop(env)) {
    return {mode: 'pilot'};
  }
  if (broadcastEmergencyStop(env)) {
    return {mode: 'public', eligibility: broadcastEligibility(env, seller ?? {
      emailConfirmed: false, sellerAgreementAccepted: false,
      stripeChargesEnabled: false, stripePayoutsEnabled: false,
      stripeRequirementsDue: true, suspended: false, banned: false})};
  }
  if (!seller) {
    return {mode: 'public', eligibility: {eligible: false,
      reason: 'Complete seller verification to host live auctions.',
      nextStep: 'Finish seller setup in your profile.'}};
  }
  return {mode: 'public', eligibility: broadcastEligibility(env, seller)};
}
