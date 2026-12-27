import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  loadMarketplaceCards, loadMarketplaceSearch, marketplaceHref, marketplaceSearchRpc,
  parseMarketplaceParams,
} from '../src/lib/marketplace-browse.ts';
import {
  applyMarketplaceFilters, hasMarketplaceFilters, marketplacePageCount,
  marketplacePagination, normalizeMarketplaceFilters,
} from '../src/lib/marketplace-filters.mjs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const paramsOf = (href) => Object.fromEntries(new URLSearchParams(href.split('?')[1] ?? ''));

test('parse defaults keep legacy browse untouched and server search off', () => {
  const options = parseMarketplaceParams({});
  assert.equal(options.tab, 'all');
  assert.deepEqual(
    [options.brand, options.size, options.condition, options.minPriceCents, options.maxPriceCents, options.sort],
    [null, null, null, null, null, 'featured'],
  );
  assert.equal(options.serverSearch, undefined);
  assert.equal(hasMarketplaceFilters(options), false);
  assert.equal(marketplaceHref(options), '/marketplace');
});

test('brand/size/condition/minPrice/maxPrice/sort parse and infer the results tab', () => {
  const options = parseMarketplaceParams({
    brand: ' New  Balance ', size: '10.5', condition: 'deadstock',
    minPrice: '100', maxPrice: '149.99', sort: 'price-asc', page: '3',
  });
  assert.equal(options.tab, 'sneakers');
  assert.equal(options.page, 3);
  assert.deepEqual(
    [options.brand, options.size, options.condition, options.minPriceCents, options.maxPriceCents, options.sort],
    ['New Balance', 10.5, 'Deadstock', 10000, 14999, 'price-asc'],
  );
  assert.equal(hasMarketplaceFilters(options), true);
});

test('invalid filter values are dropped, prices clamped, reversed range swapped', () => {
  const options = parseMarketplaceParams({
    brand: 'all', size: '10.3', condition: 'minty', minPrice: '300', maxPrice: '100', sort: 'cheapest',
  });
  assert.deepEqual(
    [options.brand, options.size, options.condition, options.sort],
    [null, null, null, 'featured'],
  );
  assert.deepEqual([options.minPriceCents, options.maxPriceCents], [10000, 30000]);
  assert.equal(parseMarketplaceParams({size: 'abc'}).size, null);
  assert.equal(parseMarketplaceParams({size: '42'}).size, 42); // EU size
  assert.equal(parseMarketplaceParams({minPrice: '-5'}).minPriceCents, null);
  assert.equal(parseMarketplaceParams({maxPrice: '99999'}).maxPriceCents, 1_000_000);
  assert.equal(normalizeMarketplaceFilters({brand: 'Nike', minPriceCents: 500}).minPriceCents, 500);
});

test('marketplaceHref round-trips the full filter set', () => {
  const options = parseMarketplaceParams({
    q: 'dunk low', type: 'buy_now', brand: 'New Balance', size: '10.5',
    condition: 'Pre-Owned', minPrice: '100.50', maxPrice: '200', sort: 'size-asc', page: '2',
  }, true);
  const href = marketplaceHref(options);
  assert.equal(
    href,
    '/marketplace?tab=sneakers&type=buy_now&q=dunk+low&brand=New+Balance&size=10.5' +
    '&condition=Pre-Owned&minPrice=100.5&maxPrice=200&sort=size-asc&page=2',
  );
  const reparsed = parseMarketplaceParams(paramsOf(href), true);
  assert.deepEqual(
    [reparsed.tab, reparsed.type, reparsed.search, reparsed.brand, reparsed.size, reparsed.condition,
      reparsed.minPriceCents, reparsed.maxPriceCents, reparsed.sort, reparsed.page],
    [options.tab, options.type, options.search, options.brand, options.size, options.condition,
      options.minPriceCents, options.maxPriceCents, options.sort, options.page],
  );
  // Defaults are omitted, and the pre-Phase-12 href shape is unchanged.
  const legacy = parseMarketplaceParams({footwear: 'women', page: '2', q: 'Nike'}, true);
  assert.equal(marketplaceHref(legacy), '/marketplace?tab=sneakers&footwear=women&q=Nike&page=2');
  assert.equal(marketplaceHref({...options, page: 1}).includes('page='), false);
});

test('without serverSearch the legacy RPCs receive no new parameters', async () => {
  const options = parseMarketplaceParams({brand: 'Nike', size: '10', sort: 'price-asc', page: '2'});
  const calls = [];
  const client = {rpc(name, args) { calls.push([name, args]); return {data: [], error: null}; }};
  assert.deepEqual(await loadMarketplaceCards(client, options), []);
  assert.deepEqual(calls, [[
    'marketplace_rotated_items',
    {p_type: 'all', p_search: '', p_limit: 25, p_offset: 24, p_category: 'sneakers'},
  ]]);
});

test('serverSearch calls the candidate RPC with filters and returns total count', async () => {
  const options = {
    ...parseMarketplaceParams({
      brand: 'Nike', size: '10', condition: 'VNDS', minPrice: '50', maxPrice: '250',
      sort: 'price-desc', page: '2', q: 'dunk',
    }, true),
    serverSearch: true,
  };
  const rows = [{id: 'a'}, {id: 'b'}];
  const calls = [];
  const client = {rpc(name, args) {
    calls.push([name, args]);
    return {data: {items: rows, total_count: 49}, error: null};
  }};
  const result = await loadMarketplaceSearch(client, options);
  assert.equal(marketplaceSearchRpc, 'marketplace_search_items');
  assert.deepEqual(calls, [[marketplaceSearchRpc, {
    p_category: 'sneakers', p_type: 'all', p_search: 'dunk', p_brand: 'Nike',
    p_size: 10, p_condition: 'VNDS', p_min_price_cents: 5000, p_max_price_cents: 25000,
    p_sort: 'price-desc', p_footwear_category: 'all', p_limit: 25, p_offset: 24,
  }]]);
  assert.deepEqual(result.items, rows);
  assert.equal(result.totalCount, 49);
  assert.equal(result.pageCount, 3); // ceil(49 / 24)
  assert.equal(result.hasNextPage, true);
  assert.equal(result.hasPreviousPage, true);
  // loadMarketplaceCards delegates and keeps its rows-only contract.
  assert.deepEqual(await loadMarketplaceCards(client, options), rows);
});

test('server search reports the total even for an empty out-of-range page', async () => {
  const options = {...parseMarketplaceParams({brand: 'Nike', page: '9'}), serverSearch: true};
  const client = {rpc: () => ({data: {items: [], total_count: 30}, error: null})};
  const result = await loadMarketplaceSearch(client, options);
  assert.deepEqual(result.items, []);
  assert.equal(result.totalCount, 30);
  assert.equal(result.pageCount, 2);
  assert.equal(result.hasNextPage, false);
});

test('pagination count helper handles totals, clamping, and unknown totals', () => {
  assert.equal(marketplacePageCount(0, 24), 0);
  assert.equal(marketplacePageCount(24, 24), 1);
  assert.equal(marketplacePageCount(25, 24), 2);
  assert.deepEqual(marketplacePagination(49, 2, 24), {
    totalCount: 49, page: 2, pageSize: 24, pageCount: 3, offset: 24,
    hasPreviousPage: true, hasNextPage: true,
  });
  assert.equal(marketplacePagination(10, 99, 24).page, 1); // clamped into range
  assert.equal(marketplacePagination(0, 1, 24).hasNextPage, false);
  assert.equal(marketplacePagination(null, 1, 24).pageCount, null);
  assert.equal(marketplacePagination(null, 1, 24).hasNextPage, null);
});

test('client refinement supports min price and case-insensitive brand/condition', () => {
  const items = [
    {id: 'a', brand: 'Nike', us_size: 10, price_cents: 9000, high_bid_cents: null, condition: 'VNDS'},
    {id: 'b', brand: 'nike', us_size: 10, price_cents: 20000, high_bid_cents: 15000, condition: 'Deadstock'},
    {id: 'c', brand: 'Jordan', us_size: 10, price_cents: 30000, high_bid_cents: null, condition: 'VNDS'},
  ];
  assert.deepEqual(
    applyMarketplaceFilters(items, {brand: 'NIKE', condition: 'vnds', minPriceCents: 5000}).map((i) => i.id),
    ['a'],
  );
  assert.deepEqual(applyMarketplaceFilters(items, {minPriceCents: 15000}).map((i) => i.id), ['b', 'c']);
});

test('candidate SQL defines the search RPC with filters, sort, and total_count', () => {
  const sql = read('supabase/release-candidates/soldkicks-phase12-marketplace-search.sql');
  assert.match(sql, /NOT APPLIED/);
  assert.match(sql, /create or replace function public\.marketplace_search_items\(/);
  for (const param of [
    'p_category text', 'p_type text', 'p_search text', 'p_brand text', 'p_size numeric',
    'p_condition text', 'p_min_price_cents integer', 'p_max_price_cents integer',
    'p_sort text', 'p_footwear_category text', 'p_limit integer', 'p_offset integer',
  ]) assert.ok(sql.includes(param), param);
  // Filter, sort, grouping, and pagination semantics.
  assert.match(sql, /lower\(l\.brand\) = lower\(btrim\(p_brand\)\)/);
  assert.match(sql, /l\.us_size = p_size/);
  assert.match(sql, /lower\(l\.condition\) = lower\(btrim\(p_condition\)\)/);
  assert.match(sql, /coalesce\(l\.high_bid_cents, l\.price_cents\) >= b\.min_cents/);
  assert.match(sql, /coalesce\(l\.high_bid_cents, l\.price_cents\) <= b\.max_cents/);
  for (const sort of ['price-asc', 'price-desc', 'size-asc', 'featured']) {
    assert.ok(sql.includes(`'${sort}'`), sort);
  }
  assert.match(sql, /distinct on \(coalesce\(m\.listing_group_id, m\.id\)\)/);
  assert.match(sql, /'total_count', coalesce\(\(select max\(total_count\) from ranked\), 0\)/);
  assert.match(sql, /limit least\(25, greatest\(0, coalesce\(p_limit, 25\)\)\)/);
  // Eligibility is at least as strict as the existing browse RPCs.
  for (const guard of [
    'l.moderated_at is null', 'l.live_moderated_at is null',
    'not public.marketplace_account_is_banned(l.seller_id)',
    'not public.storefront_start_is_suppressed(l.id)',
    "l.listing_type in ('buy_now', 'timed_auction')",
  ]) assert.ok(sql.includes(guard), guard);
  // Preflight + least-privilege grants; candidate stays out of migrations.
  assert.match(sql, /prerequisites missing/);
  assert.match(sql, /security invoker set search_path = ''/);
  assert.match(sql, /revoke all on function public\.marketplace_search_items\(/);
  assert.match(sql, /to anon, authenticated, service_role/);
});
