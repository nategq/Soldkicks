import assert from 'node:assert/strict';
import test from 'node:test';
import {sellerFulfillmentQueue} from '../src/lib/seller-fulfillment-queue.ts';

const orders = Object.freeze([
  { id: 'ready', status: 'paid' },
  { id: 'review', status: 'awaiting_shipment' },
  { id: 'shipped', status: 'shipped' },
  { id: 'delivered', status: 'delivered' },
]);

test('seller queue classifies verified paid orders without changing source order', () => {
  const hasAddress = id => id === 'ready';
  const all = sellerFulfillmentQueue(orders, undefined, true, hasAddress);
  assert.deepEqual(all.summary?.map(({ key, count }) => [key, count]), [
    ['all', 4], ['ready', 1], ['review', 1], ['shipped', 2],
  ]);
  assert.equal(all.orders, orders);
  assert.deepEqual(sellerFulfillmentQueue(orders, 'review', true, hasAddress).orders, [orders[1]]);
  assert.deepEqual(sellerFulfillmentQueue(orders, 'shipped', true, hasAddress).orders, orders.slice(2));
});

test('deep links fail back to all orders if invalid, and empty filters retain context', () => {
  assert.equal(sellerFulfillmentQueue(orders, ['ready'], true, () => true).active, 'all');
  const empty = sellerFulfillmentQueue([], 'ready', true, () => true);
  assert.equal(empty.active, 'ready');
  assert.equal(empty.empty, 'No orders are ready to ship.');
  assert.equal(empty.summary?.every(({ count }) => count === 0), true);
});

test('a load error does not report fabricated counts or missing addresses', () => {
  const result = sellerFulfillmentQueue(orders, 'review', false, () => assert.fail('unavailable'));
  assert.equal(result.summary, null);
  assert.equal(result.orders, orders);
  assert.equal(result.empty, null);
});
