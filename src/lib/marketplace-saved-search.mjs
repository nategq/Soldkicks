// Saved-search alert matching for the marketplace (Buy Now + timed
// auctions), gate-closed by default.
//
// Pure policy only: no database, email, payment, or design behavior lives
// here. A future worker (see docs/marketplace-saved-search-alerts.md) loads
// a buyer's saved searches and newly-live listings, calls matchSavedSearch
// / shouldAlertSavedSearch, and hands survivors to the existing
// marketplace notification path. Nothing alerts while the gate is closed,
// and matching never implies anything about a pair's authenticity — it
// only compares the seller's own listing fields with the buyer's filters.
//
// Filter vocabulary is shared with marketplace-filters.mjs so a saved
// search means exactly what the same filters mean while browsing.

import {
  normalizeMarketplaceBrand,
  normalizeMarketplaceCondition,
  normalizeMarketplaceSize,
  marketplacePriceParamToCents,
  marketplaceMaxPriceCents,
} from './marketplace-filters.mjs';

export const SAVED_SEARCH_GATE = 'SOLDKICKS_SAVED_SEARCH_ALERTS_ENABLED';
export const savedSearchListingTypes = Object.freeze(['buy_now', 'timed_auction']);
// A timed auction inside this window is flagged endingSoon so the worker
// can prioritize it over a fresh Buy Now match in the same digest.
export const SAVED_SEARCH_ENDING_SOON_MS = 60 * 60 * 1000;
// Re-alerting on the same listing requires a real price improvement, not
// bid noise: at least 5% and at least $5 below the last alerted price.
export const SAVED_SEARCH_PRICE_DROP_RATIO = 0.05;
export const SAVED_SEARCH_PRICE_DROP_MIN_CENTS = 500;
export const SAVED_SEARCH_DEFAULT_DAILY_CAP = 10;
export const SAVED_SEARCH_MAX_DAILY_CAP = 50;
export const SAVED_SEARCH_MAX_QUERY_LENGTH = 80;

export function savedSearchAlertsEnabled(env = {}) {
  return env?.[SAVED_SEARCH_GATE] === 'enabled';
}

// Style codes are typed with and without punctuation ("DD1391-100" vs
// "dd1391100"); compare them punctuation-insensitively.
const compact = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const words = (value) => String(value ?? '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

export function normalizeSavedSearchQuery(value) {
  if (typeof value !== 'string') return null;
  const query = value.replace(/\s+/g, ' ').trim().slice(0, SAVED_SEARCH_MAX_QUERY_LENGTH);
  if (!query || /[\u0000-\u001f\u007f]/.test(query)) return null;
  return query;
}

function normalizeListingTypes(value) {
  if (!Array.isArray(value)) return [...savedSearchListingTypes];
  const types = [...new Set(value.filter((type) => savedSearchListingTypes.includes(type)))];
  return types.length ? types : [...savedSearchListingTypes];
}

function normalizeDailyCap(value) {
  const cap = Number(value);
  if (!Number.isFinite(cap) || cap < 1) return SAVED_SEARCH_DEFAULT_DAILY_CAP;
  return Math.min(SAVED_SEARCH_MAX_DAILY_CAP, Math.floor(cap));
}

// Canonical saved-search shape. Prices accept the same dollar URL params
// as browsing (maxPrice=149.99) or explicit integer cents; a reversed
// range is swapped, matching normalizeMarketplaceFilters. A search with
// no query and no filter is returned with `usable:false` instead of
// matching the whole catalog.
export function normalizeSavedSearch(input = {}) {
  let minPriceCents = input.minPriceCents != null
    ? (Number.isFinite(Number(input.minPriceCents)) && Number(input.minPriceCents) >= 0
      ? Math.min(marketplaceMaxPriceCents, Math.round(Number(input.minPriceCents))) : null)
    : marketplacePriceParamToCents(input.minPrice);
  let maxPriceCents = input.maxPriceCents != null
    ? (Number.isFinite(Number(input.maxPriceCents)) && Number(input.maxPriceCents) >= 0
      ? Math.min(marketplaceMaxPriceCents, Math.round(Number(input.maxPriceCents))) : null)
    : marketplacePriceParamToCents(input.maxPrice);
  if (minPriceCents != null && maxPriceCents != null && minPriceCents > maxPriceCents) {
    [minPriceCents, maxPriceCents] = [maxPriceCents, minPriceCents];
  }
  const search = {
    id: typeof input.id === 'string' && input.id ? input.id : null,
    ownerId: typeof input.ownerId === 'string' && input.ownerId ? input.ownerId : null,
    query: normalizeSavedSearchQuery(input.query),
    brand: normalizeMarketplaceBrand(input.brand),
    size: normalizeMarketplaceSize(input.size),
    condition: normalizeMarketplaceCondition(input.condition),
    minPriceCents,
    maxPriceCents,
    listingTypes: normalizeListingTypes(input.listingTypes),
    dailyCap: normalizeDailyCap(input.dailyCap),
    paused: input.paused === true,
  };
  search.usable = Boolean(search.query || search.brand || search.size != null
    || search.condition || search.minPriceCents != null || search.maxPriceCents != null);
  return search;
}

// The price a buyer would actually pay attention to: current high bid on a
// timed auction once bidding starts, otherwise the listing price.
export function savedSearchEffectivePriceCents(listing = {}) {
  const highBid = Number(listing.high_bid_cents);
  if (listing.listing_type === 'timed_auction' && Number.isFinite(highBid) && highBid > 0) {
    return Math.round(highBid);
  }
  const price = Number(listing.price_cents);
  return Number.isFinite(price) && price > 0 ? Math.round(price) : null;
}

function queryMatches(listing, query) {
  const haystackWords = new Set([
    ...words(listing.brand), ...words(listing.model_name), ...words(listing.colorway),
    ...words(listing.main_color), ...words(listing.condition),
  ]);
  const styleCode = compact(listing.style_code_sku);
  // Every query token must hit: a word in the listing text, or the style
  // code (whole or as a prefix, so "DD1391" finds "DD1391-100").
  return words(query).every((token) => haystackWords.has(token)
    || (styleCode !== '' && compact(token).length >= 4 && styleCode.startsWith(compact(token))));
}

// Match one listing against one saved search. Returns null on no match,
// otherwise {score, reasons, effectivePriceCents, endingSoon}. Score is
// only a digest-ordering hint: exact size/brand/style-code hits outrank
// broad query hits, and ending-soon auctions surface first.
export function matchSavedSearch(listing = {}, rawSearch = {}, now = Date.now()) {
  const search = normalizeSavedSearch(rawSearch);
  if (!search.usable || search.paused) return null;
  if (!listing.id || listing.status !== 'active' || listing.moderated_at) return null;
  if (!search.listingTypes.includes(listing.listing_type)) return null;
  // Never alert a seller about their own listing.
  if (search.ownerId && listing.seller_id && search.ownerId === listing.seller_id) return null;

  let endingSoon = false;
  if (listing.listing_type === 'timed_auction') {
    const endsAt = Date.parse(listing.ends_at ?? '');
    if (!Number.isFinite(endsAt) || endsAt <= now) return null;
    endingSoon = endsAt - now <= SAVED_SEARCH_ENDING_SOON_MS;
  }

  const reasons = [];
  let score = 0;
  if (search.brand) {
    if ((listing.brand ?? '').toLowerCase() !== search.brand.toLowerCase()) return null;
    reasons.push('brand'); score += 20;
  }
  if (search.size != null) {
    if (Number(listing.us_size) !== search.size) return null;
    reasons.push('size'); score += 30;
  }
  if (search.condition) {
    if ((listing.condition ?? '').toLowerCase() !== search.condition.toLowerCase()) return null;
    reasons.push('condition'); score += 10;
  }
  const effectivePriceCents = savedSearchEffectivePriceCents(listing);
  if (search.minPriceCents != null || search.maxPriceCents != null) {
    if (effectivePriceCents == null) return null;
    if (search.minPriceCents != null && effectivePriceCents < search.minPriceCents) return null;
    if (search.maxPriceCents != null && effectivePriceCents > search.maxPriceCents) return null;
    reasons.push('price'); score += 15;
  }
  if (search.query) {
    if (!queryMatches(listing, search.query)) return null;
    reasons.push('query'); score += 25;
    if (compact(listing.style_code_sku) && compact(search.query) === compact(listing.style_code_sku)) {
      reasons.push('style-code'); score += 25;
    }
  }
  if (endingSoon) { reasons.push('ending-soon'); score += 5; }
  return { score, reasons, effectivePriceCents, endingSoon };
}

// Stable dedupe key for one (search, listing) pair, for the worker's
// alert ledger. Returns null when either id is missing.
export function savedSearchAlertKey(searchId, listingId) {
  if (typeof searchId !== 'string' || !searchId || typeof listingId !== 'string' || !listingId) {
    return null;
  }
  return `saved-search:${searchId}:${listingId}`;
}

// Decide whether a match may alert now, given the worker's ledger state
// for this (search, listing) pair and how many alerts the buyer already
// received today. First match alerts; a repeat alerts only on a real
// price drop (see constants) and never past the daily cap. The gate is
// checked here too so no caller can alert while it is closed.
export function shouldAlertSavedSearch({
  env = {}, match = null, lastAlertedPriceCents = null, alertsToday = 0, dailyCap,
} = {}) {
  if (!savedSearchAlertsEnabled(env)) return { alert: false, reason: 'gate-closed' };
  if (!match) return { alert: false, reason: 'no-match' };
  const cap = normalizeDailyCap(dailyCap);
  if (Number(alertsToday) >= cap) return { alert: false, reason: 'daily-cap' };
  if (lastAlertedPriceCents == null) return { alert: true, reason: 'first-match' };
  const last = Number(lastAlertedPriceCents);
  const current = match.effectivePriceCents;
  if (!Number.isFinite(last) || last <= 0 || current == null) {
    return { alert: false, reason: 'already-alerted' };
  }
  const drop = last - current;
  if (drop >= SAVED_SEARCH_PRICE_DROP_MIN_CENTS && drop / last >= SAVED_SEARCH_PRICE_DROP_RATIO) {
    return { alert: true, reason: 'price-drop' };
  }
  return { alert: false, reason: 'already-alerted' };
}

// Rank matches for a digest: ending-soon auctions first, then score,
// then cheapest effective price. Input rows are {listing, match}.
export function rankSavedSearchMatches(rows = []) {
  return [...rows]
    .filter((row) => row?.match)
    .sort((a, b) => Number(b.match.endingSoon) - Number(a.match.endingSoon)
      || b.match.score - a.match.score
      || (a.match.effectivePriceCents ?? Number.POSITIVE_INFINITY)
        - (b.match.effectivePriceCents ?? Number.POSITIVE_INFINITY));
}
