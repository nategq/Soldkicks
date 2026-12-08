import {buildDirectAuctionBrowserEntry} from '../../../../lib/soldkicks-direct-auction-browser-entry.mjs';

export const dynamic='force-dynamic';
export const runtime='nodejs';

// Intentionally no live composition: setting place/deploy flags cannot mount the
// fixture. A reviewed private projection, account-bound Stripe Customer and
// immutable shipping proof are required before any hosted wiring.
const unavailable=buildDirectAuctionBrowserEntry(undefined);
export const GET=unavailable;
export const POST=unavailable;
