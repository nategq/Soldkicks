import 'server-only';
import {
  buildOrdinaryStorefrontConsent, buildOrdinaryStorefrontWinnerRequest,
  type OrdinaryStorefrontConsent,
} from './ordinary-storefront-winner-contract';

const listingUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const lane = 'ordinary_storefront';

type ConsentArgs = Parameters<typeof buildOrdinaryStorefrontConsent>;
type AwardArgs = Parameters<typeof buildOrdinaryStorefrontWinnerRequest>;
type LockedQuery = Readonly<{
  query: (sql: string, args: unknown[]) => Promise<{rows: {value: unknown}[]}>;
}>;
type LockedConsent = Readonly<{
  // Produced only by the dedicated canonical transaction, not client input.
  fencing: 'exclusive_test_lane';
  legacySettlement: 'absent_and_fenced';
  context: ConsentArgs[1];
  bid: ConsentArgs[3];
  bidWindow: ConsentArgs[4];
  authorization: ConsentArgs[2];
  shippingPinId: string;
}>;
type LockedAward = Readonly<{
  // A stored primary award; never invoke the legacy preparer to find a bid.
  fencing: 'exclusive_test_lane';
  legacySettlement: 'absent_and_fenced';
  ordinal: 1;
  award: AwardArgs[1];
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
  const result = await tx.query(`select true as value from soldkicks_ordinary_auction_review.scopes s
    where s.lane = $1 and s.scope_id = $2 and s.listing_id = $2 and s.room_id is null and s.seller_id = $3
      and s.seller_account = $4 and s.opens_at = $5 and s.closes_at = $6 and not s.livemode
      and exists (select 1 from soldkicks_ordinary_auction_review.storefront_lane_owners o
        where o.listing_id = s.listing_id and o.seller_id = s.seller_id and o.lane = 'ordinary_storefront_sandbox')
    for update of s`, [
    lane, listingId, sellerId, accountId,
    new Date(opensAtMs).toISOString(), new Date(closesAtMs).toISOString(),
  ]);
  return result.rows.length === 1 && result.rows[0].value === true;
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
  const consent = buildOrdinaryStorefrontConsent(
    env, facts.context, facts.authorization, facts.bid, facts.bidWindow, now,
  );
  if (!consent || !await sameLockedScope(tx, consent.listingId, consent.sellerId,
    consent.sellerAccountId, consent.opensAtMs, consent.closesAtMs)) return false;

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
  if (!isExclusive(facts) || facts.ordinal !== 1 || !listingUuid.test(facts.resolvedShippingPin.id)) return null;
  const winner = buildOrdinaryStorefrontWinnerRequest(
    env, facts.award, facts.consent, facts.context, facts.resolvedShippingPin.shipping, now,
  );
  if (!winner || !await sameLockedScope(tx, winner.listingId, winner.sellerId,
    winner.sellerAccountId, facts.award.opensAtMs, facts.award.closesAtMs)) return null;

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
