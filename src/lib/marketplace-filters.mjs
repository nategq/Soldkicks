// Client-side refinement of the marketplace results already loaded on the
// page. The browse RPCs cap a page at 25 rows and do not accept brand, size,
// price, or sort parameters, so these filters narrow/sort the loaded page
// only; they never claim to search the full catalog. Condition is not
// returned by the browse RPCs, so it is filtered only when present.
export const marketplaceSorts = [
  ['featured', 'Featured'],
  ['price-asc', 'Price: low to high'],
  ['price-desc', 'Price: high to low'],
  ['size-asc', 'Size: small to large'],
];

export function marketplaceFilterOptions(items) {
  const brands = [...new Set(items.map((item) => item.brand).filter(Boolean))].sort();
  const sizes = [...new Set(items.map((item) => item.us_size).filter((size) => Number.isFinite(size)))].sort((a, b) => a - b);
  const conditions = [...new Set(items.map((item) => item.condition).filter(Boolean))].sort();
  return { brands, sizes, conditions };
}

export function applyMarketplaceFilters(items, filters = {}) {
  const brand = filters.brand || 'all';
  const condition = filters.condition || 'all';
  const size = filters.size === 'all' || filters.size == null ? null : Number(filters.size);
  const maxPriceCents = filters.maxPriceCents == null ? null : Number(filters.maxPriceCents);
  const priceOf = (item) => item.high_bid_cents ?? item.price_cents ?? Number.POSITIVE_INFINITY;
  const filtered = items.filter((item) =>
    (brand === 'all' || item.brand === brand) &&
    (condition === 'all' || item.condition === condition) &&
    (size === null || item.us_size === size) &&
    (maxPriceCents === null || priceOf(item) <= maxPriceCents));
  switch (filters.sort) {
    case 'price-asc': return [...filtered].sort((a, b) => priceOf(a) - priceOf(b));
    case 'price-desc': return [...filtered].sort((a, b) => priceOf(b) - priceOf(a));
    case 'size-asc': return [...filtered].sort((a, b) => (a.us_size ?? Infinity) - (b.us_size ?? Infinity));
    default: return filtered;
  }
}
