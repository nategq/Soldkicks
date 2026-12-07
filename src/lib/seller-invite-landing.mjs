import { liveSellerPilotEntryAllowed, liveSellerPilotEntryPath } from './soldkicks-live-seller-onboarding-pilot.mjs';
import { hasSoldKicksAdminAccess, pinnedSoldKicksProductionAdmin } from './soldkicks-admin-access.mjs';

const productionSite = 'https://soldkicks.com';
const productionDb = 'https://aloahvgxogdhyflipppr.supabase.co';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

// The verified invite token and cookie must resolve to the same authenticated
// user. Never treat a preexisting browser session, query param, or a signup's
// user-editable metadata as proof of an invitation.
export function inviteSessionMatches(session, tokenUser, cookieUser) {
  return typeof tokenUser?.id === 'string' && tokenUser.id.length > 0 &&
    tokenUser.id === session?.user?.id && tokenUser.id === cookieUser?.id &&
    typeof tokenUser.email_confirmed_at === 'string' &&
    Number.isFinite(Date.parse(tokenUser.email_confirmed_at));
}

// Navigation only: the actual pilot still checks verified identity, profile,
// trade restrictions, Official Drops ownership and qualified Stripe linkage.
export function privateSellerSetupDestination(env, viewer) {
  const id = env?.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE;
  const ownerId = pinnedSoldKicksProductionAdmin(env);
  const email = viewer?.email?.trim().toLowerCase();
  if (env?.VERCEL_ENV !== 'production' || env.NEXT_PUBLIC_APP_URL !== productionSite ||
    env.NEXT_PUBLIC_SUPABASE_URL !== productionDb || !uuid.test(id ?? '') ||
    viewer?.id !== id || !email || !ownerId || hasSoldKicksAdminAccess(viewer, env) ||
    typeof viewer.email_confirmed_at !== 'string' || !Number.isFinite(Date.parse(viewer.email_confirmed_at))) return null;
  return liveSellerPilotEntryAllowed(env, viewer) ? liveSellerPilotEntryPath : '/profile?view=seller';
}
