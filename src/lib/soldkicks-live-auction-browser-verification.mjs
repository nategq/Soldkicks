import {hasSoldKicksAdminAccess, pinnedSoldKicksProductionAdmin} from './soldkicks-admin-access.mjs';
import {multiSellerLiveRoomEndpoint} from './soldkicks-multi-seller-live-panel-contract.mjs';

// This mapping is installed with the application. It has no seller account,
// inventory, or row in the production auction and settlement ledgers.
const verificationRound = Object.freeze({
  roomId: 'afdc8b13-97ef-405c-8ce2-9c40548168ca',
  roundId: 'c5e9a7f2-d79f-4855-9b35-186f408dbab7',
  listingLabel: 'Verification sneaker',
  openingCents: 3000,
});
export const liveAuctionVerificationRoomId = verificationRound.roomId;
export const liveAuctionVerificationStudioPath = '/sell/studio/auction-verification';

export function isLiveAuctionVerificationRoom(roomId) {
  return typeof roomId === 'string' && roomId.toLowerCase() === liveAuctionVerificationRoomId;
}

/** @param {(NonNullable<Parameters<typeof hasSoldKicksAdminAccess>[0]> & {is_anonymous?: boolean}) | null | undefined} user */
export function canReadLiveAuctionVerification(user, env = process.env) {
  return /^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA ?? '') &&
    Boolean(pinnedSoldKicksProductionAdmin(env)) && user?.is_anonymous === false && hasSoldKicksAdminAccess(user, env);
}

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Vary': 'Origin, Cookie, Sec-Fetch-Site',
};
const unavailable = () => Response.json({state: 'unavailable'}, {status: 404, headers});

/** @param {Request} request
 * @param {{env?: NodeJS.ProcessEnv, viewer: () => Promise<Parameters<typeof canReadLiveAuctionVerification>[0] | null>}} options
 */
export async function readLiveAuctionVerification(request, {env = process.env, viewer}) {
  const url = new URL(request.url);
  const role = url.searchParams.get('verificationSeat');
  const origin = request.headers.get('origin');
  if (request.method !== 'GET' || url.origin !== 'https://soldkicks.com' || url.pathname !== multiSellerLiveRoomEndpoint ||
      (origin !== null && origin !== url.origin) || ![null, 'same-origin'].includes(request.headers.get('sec-fetch-site')) ||
      [...url.searchParams.keys()].sort().join(',') !== 'roomId,verificationSeat' ||
      url.searchParams.get('roomId') !== liveAuctionVerificationRoomId || !['seller', 'buyer'].includes(role)) return unavailable();

  if (!canReadLiveAuctionVerification(await viewer(), env)) return unavailable();

  return Response.json({
    roomId: verificationRound.roomId,
    roundId: verificationRound.roundId,
    listingLabel: verificationRound.listingLabel,
    role,
    state: 'preparing',
    testMode: false,
    verification: true,
    payments: false,
    canBid: false,
    readyToBid: false,
    cardReady: false,
    shippingReady: false,
    readyCount: 0,
    nextCents: verificationRound.openingCents,
    serverNow: new Date().toISOString(),
    startsAt: null,
    endsAt: null,
  }, {headers});
}
