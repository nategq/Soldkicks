import test from 'node:test';
import assert from 'node:assert/strict';
import {applyMarketplaceFilters, marketplaceFilterOptions} from '../src/lib/marketplace-filters.mjs';

const items = [
  {id: 'a', brand: 'Jordan', us_size: 10, price_cents: 20000, high_bid_cents: null, condition: 'Deadstock'},
  {id: 'b', brand: 'Nike', us_size: 9, price_cents: 12000, high_bid_cents: 15000, condition: 'Pre-Owned'},
  {id: 'c', brand: 'Jordan', us_size: 11, price_cents: 9000, high_bid_cents: null},
];

test('filter options derive from loaded items only', () => {
  assert.deepEqual(marketplaceFilterOptions(items), {
    brands: ['Jordan', 'Nike'], sizes: [9, 10, 11], conditions: ['Deadstock', 'Pre-Owned'],
  });
});

test('brand, size, condition, and max-price filters combine', () => {
  assert.deepEqual(applyMarketplaceFilters(items, {brand: 'Jordan'}).map(i => i.id), ['a', 'c']);
  assert.deepEqual(applyMarketplaceFilters(items, {size: '9'}).map(i => i.id), ['b']);
  assert.deepEqual(applyMarketplaceFilters(items, {condition: 'Deadstock'}).map(i => i.id), ['a']);
  // High bid wins over list price for the price ceiling.
  assert.deepEqual(applyMarketplaceFilters(items, {maxPriceCents: 14000}).map(i => i.id), ['c']);
});

test('sorts by effective price and size without mutating input', () => {
  assert.deepEqual(applyMarketplaceFilters(items, {sort: 'price-asc'}).map(i => i.id), ['c', 'b', 'a']);
  assert.deepEqual(applyMarketplaceFilters(items, {sort: 'price-desc'}).map(i => i.id), ['a', 'b', 'c']);
  assert.deepEqual(applyMarketplaceFilters(items, {sort: 'size-asc'}).map(i => i.id), ['b', 'a', 'c']);
  assert.deepEqual(items.map(i => i.id), ['a', 'b', 'c']);
});
