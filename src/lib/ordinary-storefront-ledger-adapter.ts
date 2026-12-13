import 'server-only';
import {ordinaryAuctionPreflight, ordinaryAuctionPreflightEnabled} from './ordinary-auction-preflight';
import {
  buildOrdinaryStorefrontConsent, buildOrdinaryStorefrontWinnerRequest,
  type OrdinaryStorefrontConsent,
} from './ordinary-storefront-winner-contract';

const listingUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const lane = 'ordinary_storefront';
const postgresBigint = /^[1-9][0-9]{0,18}$/;
const maxBigint = '9223372036854775807';
const validDate = (ms: number) => Number.isSafeInteger(ms) && ms > 0 && ms <= 8_640_000_000_000_000;

type ConsentArgs = Parameters<typeof buildOrdinaryStorefrontConsent>;
type AwardArgs = Parameters<typeof buildOrdinaryStorefrontWinnerRequest>;
type LockedQuery = Readonly<{
  query: (sql: string, args: unknown[]) => Promise<{rows: {value: unknown}[]}>;
}>;
type LockedConsent = Readonly<{
  // Produced only by the dedicated canonical transaction, not client input.
  // The writer must already have projected the exact canonical bid.
  fencing: 'exclusive_test_lane';
  legacySettlement: 'absent_and_fenced';
  context: ConsentArgs[1];
  bid: Omit<ConsentArgs[3], 'id'> & Readonly<{canonicalBidId: string}>;
  bidWindow: ConsentArgs[4];
  authorization: ConsentArgs[2];
  shippingPinId: string;
}>;
type LockedAward = Readonly<{
  // A stored primary award; never invoke the legacy preparer to find a bid.
  fencing: 'exclusive_test_lane';
  legacySettlement: 'absent_and_fenced';
  ordinal: 1;
  award: Omit<AwardArgs[1], 'winnerBidId'> & Readonly<{canonicalWinnerBidId: string}>;
  consent: OrdinaryStorefrontConsent;
  context: AwardArgs[3];
  resolvedShippingPin: Readonly<{id: string; shipping: unknown}>;
}>;

function isExclusive(facts: LockedConsent | LockedAward) {
  return facts.fencing === 'exclusive_test_lane' && facts.legacySettlement === 'absent_and_fenced';
}
async function value(tx: LockedQuery, sql: string, args: unknown[]) {
  const result = await tx.query(sql, args);
  if (result.rows.length !== 1) throw new Error('Unexpected ordinary storefront ledger response');
  return result.rows[0].value;
}

// Confirm the private scope matches the locked canonical window and binding.
// In addition to the caller's canonical listing lock, hold this row through the
// consent / award / reservation operations so another write cannot race it.
async function sameLockedScope(
  tx: LockedQuery, listingId: string, sellerId: string, accountId: string,
  opensAtMs: number, closesAtMs: number,
) {
  if (!listingUuid.test(listingId) || !listingUuid.test(sellerId)
    || !validDate(opensAtMs) || !validDate(closesAtMs)) return false;
  const opensAt = new Date(opensAtMs).toISOString(), closesAt = new Date(closesAtMs).toISOString();
  const listing = await tx.query(`select true as value from public.sneaker_listings
    where id = $1 and seller_id = $2 and listing_type = 'timed_auction' and status = 'active'
      and moderated_at is null and not is_official and not is_dropship and not ordinary_buy_now
      and stream_id is null and listing_group_id is null
      and storefront_starts_at = $3 and ends_at = $4 for update`, [listingId, sellerId, opensAt, closesAt]);
  if (listing.rows.length !== 1 || listing.rows[0].value !== true) return false;
  const result = await tx.query(`select true as value from soldkicks_ordinary_auction_review.scopes s
    where s.lane = $1 and s.scope_id = $2 and s.listing_id = $2 and s.room_id is null and s.seller_id = $3
      and s.seller_account = $4 and s.opens_at = $5 and s.closes_at = $6 and not s.livemode
      and exists (select 1 from soldkicks_ordinary_auction_review.storefront_lane_owners o
        where o.listing_id = s.listing_id and o.seller_id = s.seller_id and o.lane = 'ordinary_storefront_sandbox')
    for update of s`, [
    lane, listingId, sellerId, accountId,
    opensAt, closesAt,
  ]);
  return result.rows.length === 1 && result.rows[0].value === true;
}

// Lookup is from the canonical bigint, not an evidence ID supplied by a
// caller. Also verify the inverse mapping against the exact accepted bid and
// its retained full timestamp. The assignment check for a winner only verifies
// the current canonical high-bid pointer and the existing primary tie rule;
// it does not advance/rewrite the auction or choose a fallback winner.
async function resolvedProjection(
  tx: LockedQuery, canonicalId: string, listingId: string, buyerId: string,
  amountCents: number, acceptedMs: number, mustBeWinner: boolean,
) {
  if (typeof canonicalId !== 'string' || !postgresBigint.test(canonicalId)
    || (canonicalId.length === maxBigint.length && canonicalId > maxBigint)
    || !listingUuid.test(listingId) || !listingUuid.test(buyerId)
    || !Number.isSafeInteger(amountCents) || amountCents < 500 || amountCents > 1_000_000
    || !validDate(acceptedMs)) return null;

  const result = await tx.query(`select p.evidence_id as value
    from soldkicks_ordinary_auction_review.storefront_bid_projection p
    where p.canonical_bid_id = $1::bigint and p.listing_id = $2
      and soldkicks_ordinary_auction_review.resolve_storefront_bid_reference(
        $2,p.evidence_id,$3,$4,$5) = p.canonical_bid_id::text
      and (not $6::boolean or exists (
        select 1 from public.sneaker_listings l
        where l.id = p.listing_id and l.ends_at <= clock_timestamp()
          and l.high_bidder_id = p.bidder_id and l.high_bid_cents = p.amount_cents
          and p.canonical_bid_id = (select b.id from public.bids b
            where b.listing_id = l.id and b.bidder_id = l.high_bidder_id and b.amount_cents = l.high_bid_cents
            order by b.id desc limit 1)
      ))`, [canonicalId, listingId, buyerId, amountCents, new Date(acceptedMs).toISOString(), mustBeWinner]);
  if (result.rows.length === 0) return null;
  const evidence = result.rows[0].value;
  if (result.rows.length !== 1 || typeof evidence !== 'string' || !listingUuid.test(evidence))
    throw new Error('Unexpected ordinary storefront bid projection response');
  return evidence;
}

// Provider-disconnected seam. The caller must already own the listing/scope
// lock and use the same DB transaction as the canonical accepted-bid and
// buyer authorization writer. A canonical lane lock and read adapter must
// be implemented before use by any route. Neither test lane flags nor a
// structurally valid input alone prove that those prerequisites are met.
export async function recordLockedOrdinaryStorefrontBid(
  tx: LockedQuery, env: NodeJS.ProcessEnv, facts: LockedConsent, now = Date.now(),
) {
  if (!isExclusive(facts) || !listingUuid.test(facts.shippingPinId)) return false;
  const preflight = ordinaryAuctionPreflight(env, facts.context, facts.authorization);
  if (preflight?.lane !== lane || !await sameLockedScope(tx, preflight.listingId, preflight.sellerId,
    preflight.sellerAccountId, facts.bidWindow.opensAtMs, facts.bidWindow.closesAtMs)) return false;
  const evidenceId = await resolvedProjection(tx, facts.bid.canonicalBidId, facts.bid.listingId,
    facts.bid.buyerId, facts.bid.amountCents, facts.bid.placedAtMs, false);
  if (!evidenceId) return false;
  const consent = buildOrdinaryStorefrontConsent(
    env, facts.context, facts.authorization, {...facts.bid, id: evidenceId}, facts.bidWindow, now,
  );
  if (!consent) return false;

  const stored = await value(tx, `select soldkicks_ordinary_auction_review.record_consent(
    $1,$2,$3,$4,$5,$6,$7,$8) as value`, [
    lane, consent.listingId, consent.bidId, consent.buyerId, consent.bidCents,
    new Date(consent.placedAtMs).toISOString(), consent.termsVersion, facts.shippingPinId,
  ]);
  if (typeof stored !== 'boolean') throw new Error('Unexpected ordinary storefront consent response');
  return stored;
}

// Requires the closed canonical first award, consent read from accepted-bid
// evidence, and the pin lookup to remain under that same locked transaction.
// No route imports this code. Return values are ledger evidence only, not a
// dispatch lease, provider idempotency key, charge authorization, or payout.
export async function reserveLockedOrdinaryStorefrontWinner(
  tx: LockedQuery, env: NodeJS.ProcessEnv, facts: LockedAward, now = Date.now(),
) {
  if (!isExclusive(facts) || !ordinaryAuctionPreflightEnabled(env) || facts.ordinal !== 1
    || facts.award.holdReason !== null || !listingUuid.test(facts.resolvedShippingPin.id)) return null;
  if (!await sameLockedScope(tx, facts.award.listingId, facts.award.sellerId, facts.consent.sellerAccountId,
    facts.award.opensAtMs, facts.award.closesAtMs)) return null;
  const evidenceId = await resolvedProjection(tx, facts.award.canonicalWinnerBidId, facts.award.listingId,
    facts.award.buyerId, facts.award.amountCents, facts.consent.placedAtMs, true);
  if (!evidenceId) return null;
  const winner = buildOrdinaryStorefrontWinnerRequest(
    env, {...facts.award, winnerBidId: evidenceId}, facts.consent, facts.context, facts.resolvedShippingPin.shipping, now,
  );
  if (!winner) return null;

  const claimId = await value(tx, `select soldkicks_ordinary_auction_review.claim_winner(
    $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as value`, [
    lane, winner.listingId, winner.listingId, null, winner.sellerId, winner.sellerAccountId,
    winner.winnerBidId, winner.buyerId, winner.bidCents, facts.resolvedShippingPin.id,
    new Date(facts.award.finalizedAtMs).toISOString(), facts.award.holdReason,
  ]);
  if (claimId === null) return null;
  if (typeof claimId !== 'string' || !listingUuid.test(claimId))
    throw new Error('Unexpected ordinary storefront claim response');
  const reservationKey = await value(tx, `select soldkicks_ordinary_auction_review.reserve_winner_attempt(
    $1,$2,$3,$4) as value`, [lane, winner.listingId, claimId, facts.award.holdReason]);
  if (reservationKey === null) return null;
  if (reservationKey !== 'sk-ordinary-auction-reservation-v1:' + lane + ':' + winner.listingId)
    throw new Error('Unexpected ordinary storefront reservation response');
  return {claimId, reservationKey, state: 'evidence_only' as const};
}
