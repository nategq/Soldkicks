export const fulfillmentFilters = [
  { key: 'all', label: 'All paid orders', empty: 'No paid orders yet.' },
  { key: 'ready', label: 'Ready to ship', empty: 'No orders are ready to ship.' },
  { key: 'review', label: 'Needs address review', empty: 'No orders need address review.' },
  { key: 'shipped', label: 'Shipped & delivered', empty: 'No orders have been shipped or delivered yet.' },
] as const;

type Filter = (typeof fulfillmentFilters)[number]['key'];
type FulfillmentOrder = { id: string; status: string };

export function sellerFulfillmentQueue<T extends FulfillmentOrder>(
  orders: readonly T[],
  request: unknown,
  addressesAvailable: boolean,
  hasAddress: (id: string) => boolean,
) {
  // An unavailable address result is not evidence of a missing address.
  if (!addressesAvailable) return { orders, summary: null, active: 'all' as const, empty: null };
  const active: Filter = fulfillmentFilters.find(({ key }) => key === request)?.key ?? 'all';
  const buckets: Record<Exclude<Filter, 'all'>, T[]> = { ready: [], review: [], shipped: [] };
  for (const order of orders) {
    if (order.status === 'shipped' || order.status === 'delivered') buckets.shipped.push(order);
    else if (order.status === 'paid' || order.status === 'awaiting_shipment') {
      buckets[hasAddress(order.id) ? 'ready' : 'review'].push(order);
    }
  }
  const summary = fulfillmentFilters.map(filter => ({
    ...filter, count: filter.key === 'all' ? orders.length : buckets[filter.key].length,
  }));
  return {
    orders: active === 'all' ? orders : buckets[active],
    summary,
    active,
    empty: summary.find(({ key }) => key === active)?.empty ?? null,
  };
}
