import assert from 'node:assert/strict';
import test from 'node:test';

import {
  matchSavedSearch,
  normalizeSavedSearch,
  rankSavedSearchMatches,
  savedSearchAlertKey,
  savedSearchAlertsEnabled,
  savedSearchEffectivePriceCents,
  shouldAlertSavedSearch,
} from '../src/lib/marketplace-saved-search.mjs';

const NOW = Date.parse('2026-12-27T20:00:00Z');
const listing = (overrides = {}) => ({
  id: 'listing-1', seller_id: 'seller-1', brand: 'Nike', model_name: 'Dunk Low Retro',
  colorway: 'White/Black', main_color: 'White', style_code_sku: 'DD1391-100',
  condition: 'Deadstock', us_size: 10.5, price_cents: 12000, high_bid_cents: null,
  listing_type: 'buy_now', status: 'active', moderated_at: null, ends_at: null,
  ...overrides,
});
const search = (overrides = {}) => ({ id: 'search-1', ownerId: 'buyer-1', brand: 'Nike', size: 10.5, ...overrides });

test('gate is closed unless explicitly enabled', () => {
  assert.equal(savedSearchAlertsEnabled({}), false);
  assert.equal(savedSearchAlertsEnabled({ SOLDKICKS_SAVED_SEARCH_ALERTS_ENABLED: 'true' }), false);
  assert.equal(savedSearchAlertsEnabled({ SOLDKICKS_SAVED_SEARCH_ALERTS_ENABLED: 'enabled' }), true);
});

test('normalization shares browse vocabulary and rejects an empty search', () => {
  const normalized = normalizeSavedSearch({ brand: ' Nike ', size: '10.5', condition: 'deadstock', maxPrice: '149.99' });
  assert.deepEqual(
    [normalized.brand, normalized.size, normalized.condition, normalized.maxPriceCents, normalized.usable],
    ['Nike', 10.5, 'Deadstock', 14999, true],
  );
  assert.equal(normalizeSavedSearch({}).usable, false);
  assert.equal(normalizeSavedSearch({ brand: 'all', size: 'all' }).usable, false);
  // Reversed price range is swapped, like browse filters.
  const swapped = normalizeSavedSearch({ minPrice: 200, maxPrice: 100 });
  assert.deepEqual([swapped.minPriceCents, swapped.maxPriceCents], [10000, 20000]);
  assert.deepEqual(normalizeSavedSearch({ brand: 'Nike', listingTypes: ['live_auction'] }).listingTypes,
    ['buy_now', 'timed_auction']);
  assert.equal(normalizeSavedSearch({ brand: 'Nike', dailyCap: 999 }).dailyCap, 50);
});

test('brand + exact size match scores with reasons; mismatches do not match', () => {
  const match = matchSavedSearch(listing(), search(), NOW);
  assert.deepEqual(match.reasons, ['brand', 'size']);
  assert.equal(match.effectivePriceCents, 12000);
  assert.equal(match.endingSoon, false);
  assert.equal(matchSavedSearch(listing({ us_size: 11 }), search(), NOW), null);
  assert.equal(matchSavedSearch(listing({ brand: 'Adidas' }), search(), NOW), null);
  assert.equal(matchSavedSearch(listing(), search({ condition: 'VNDS' }), NOW), null);
});

test('query tokens must all hit; style code matches punctuation-insensitively', () => {
  assert.ok(matchSavedSearch(listing(), { query: 'dunk white' }, NOW));
  assert.equal(matchSavedSearch(listing(), { query: 'dunk panda' }, NOW), null);
  const byStyle = matchSavedSearch(listing(), { query: 'dd1391100' }, NOW);
  assert.ok(byStyle.reasons.includes('style-code'));
  assert.ok(matchSavedSearch(listing(), { query: 'DD1391' }, NOW));
});

test('inactive, moderated, own, and wrong-type listings never match', () => {
  assert.equal(matchSavedSearch(listing({ status: 'sold' }), search(), NOW), null);
  assert.equal(matchSavedSearch(listing({ moderated_at: '2026-12-27T00:00:00Z' }), search(), NOW), null);
  assert.equal(matchSavedSearch(listing(), search({ ownerId: 'seller-1' }), NOW), null);
  assert.equal(matchSavedSearch(listing(), search({ listingTypes: ['timed_auction'] }), NOW), null);
  assert.equal(matchSavedSearch(listing(), search({ paused: true }), NOW), null);
  assert.equal(matchSavedSearch(listing(), {}, NOW), null);
});

test('timed auctions use high bid as effective price and flag ending soon', () => {
  const auction = listing({
    listing_type: 'timed_auction', price_cents: 5000, high_bid_cents: 9000,
    ends_at: new Date(NOW + 30 * 60 * 1000).toISOString(),
  });
  assert.equal(savedSearchEffectivePriceCents(auction), 9000);
  const match = matchSavedSearch(auction, search({ maxPrice: 100 }), NOW);
  assert.equal(match.endingSoon, true);
  assert.ok(match.reasons.includes('ending-soon'));
  // Above the buyer's ceiling once bidding passes it: no match.
  assert.equal(matchSavedSearch({ ...auction, high_bid_cents: 11000 }, search({ maxPrice: 100 }), NOW), null);
  // Ended auctions never match.
  assert.equal(matchSavedSearch(
    { ...auction, ends_at: new Date(NOW - 1000).toISOString() }, search(), NOW), null);
});

test('alert decision: gate, first match, price-drop re-alert, daily cap', () => {
  const match = matchSavedSearch(listing(), search(), NOW);
  const env = { SOLDKICKS_SAVED_SEARCH_ALERTS_ENABLED: 'enabled' };
  assert.deepEqual(shouldAlertSavedSearch({ env: {}, match }), { alert: false, reason: 'gate-closed' });
  assert.deepEqual(shouldAlertSavedSearch({ env, match }), { alert: true, reason: 'first-match' });
  assert.deepEqual(shouldAlertSavedSearch({ env, match, lastAlertedPriceCents: 12000 }),
    { alert: false, reason: 'already-alerted' });
  // $120 -> $110 is >=5% and >=$5: re-alert. $120 -> $118 is neither.
  const dropped = { ...match, effectivePriceCents: 11000 };
  assert.deepEqual(shouldAlertSavedSearch({ env, match: dropped, lastAlertedPriceCents: 12000 }),
    { alert: true, reason: 'price-drop' });
  const barely = { ...match, effectivePriceCents: 11800 };
  assert.equal(shouldAlertSavedSearch({ env, match: barely, lastAlertedPriceCents: 12000 }).alert, false);
  assert.deepEqual(shouldAlertSavedSearch({ env, match, alertsToday: 10, dailyCap: 10 }),
    { alert: false, reason: 'daily-cap' });
});

test('dedupe key and digest ranking', () => {
  assert.equal(savedSearchAlertKey('s1', 'l1'), 'saved-search:s1:l1');
  assert.equal(savedSearchAlertKey('', 'l1'), null);
  const rows = [
    { listing: { id: 'a' }, match: { score: 80, endingSoon: false, effectivePriceCents: 5000 } },
    { listing: { id: 'b' }, match: { score: 20, endingSoon: true, effectivePriceCents: 9000 } },
    { listing: { id: 'c' }, match: null },
    { listing: { id: 'd' }, match: { score: 80, endingSoon: false, effectivePriceCents: 4000 } },
  ];
  assert.deepEqual(rankSavedSearchMatches(rows).map((row) => row.listing.id), ['b', 'd', 'a']);
});
