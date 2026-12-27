// Shared marketplace filter vocabulary and pure helpers.
//
// Two consumers:
//  1. Client-side refinement of the results already loaded on the page
//     (applyMarketplaceFilters). The legacy browse RPCs cap a page at 25
//     rows and do not accept brand, size, price, or sort parameters, so
//     refinement narrows/sorts the loaded page only.
//  2. Full-catalog server search (Phase 12): URL parameters are normalized
//     here, carried by BrowseOptions, and only sent to the candidate
//     `marketplace_search_items` RPC when the caller explicitly enables
//     `serverSearch`. Until that RPC is applied and the flag is turned on,
//     the URL filters do not search beyond the loaded page.
//
// Price URL parameters (minPrice/maxPrice) are dollars, e.g. `maxPrice=149.99`;
// internally everything is integer cents. Size is the listing's numeric
// `us_size` value; US (<=16) and EU (>=36) ranges do not overlap, so one
// numeric parameter is unambiguous.

export const marketplaceSorts = [
  ['featured', 'Featured'],
  ['price-asc', 'Price: low to high'],
  ['price-desc', 'Price: high to low'],
  ['size-asc', 'Size: small to large'],
];

export const marketplaceConditions = ['Deadstock', 'VNDS', 'Pre-Owned', 'Not specified'];

// Listing price_cents is constrained to 500..1_000_000 ($5..$10,000).
export const marketplaceMaxPriceCents = 1_000_000;

const sortValues = new Set(marketplaceSorts.map(([value]) => value));

export function normalizeMarketplaceSort(value) {
  return sortValues.has(value) ? value : 'featured';
}

export function normalizeMarketplaceBrand(value) {
  if (typeof value !== 'string') return null;
  const brand = value.replace(/\s+/g, ' ').trim().slice(0, 64);
  if (!brand || brand.toLowerCase() === 'all' || /[\u0000-\u001f\u007f]/.test(brand)) return null;
  return brand;
}

export function normalizeMarketplaceCondition(value) {
  if (typeof value !== 'string') return null;
  const wanted = value.trim().toLowerCase();
  if (!wanted || wanted === 'all') return null;
  return marketplaceConditions.find((condition) => condition.toLowerCase() === wanted) ?? null;
}

export function normalizeMarketplaceSize(value) {
  if (value == null || value === '' || value === 'all') return null;
  const size = Number(value);
  // Half sizes only, covering kids/US/EU listing sizes.
  if (!Number.isFinite(size) || size < 0.5 || size > 51 || !Number.isInteger(size * 2)) return null;
  return size;
}

// Dollars (URL) -> integer cents, or null when unset/invalid.
export function marketplacePriceParamToCents(value) {
  if (value == null || value === '' || value === 'all') return null;
  const dollars = Number(value);
  if (!Number.isFinite(dollars) || dollars < 0) return null;
  return Math.min(marketplaceMaxPriceCents, Math.round(dollars * 100));
}

// Integer cents -> compact dollars string for URLs (10000 -> "100").
export function marketplaceCentsToPriceParam(cents) {
  if (cents == null || !Number.isFinite(cents)) return null;
  const value = Math.max(0, Math.min(marketplaceMaxPriceCents, Math.round(cents)));
  return String(value / 100);
}

// Normalize raw URL-ish filter input into the canonical filter shape used by
// BrowseOptions and the server-search RPC. A reversed price range is swapped
// so the range still means what the shopper asked for.
export function normalizeMarketplaceFilters(input = {}) {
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
  return {
    brand: normalizeMarketplaceBrand(input.brand),
    size: normalizeMarketplaceSize(input.size),
    condition: normalizeMarketplaceCondition(input.condition),
    minPriceCents,
    maxPriceCents,
    sort: normalizeMarketplaceSort(input.sort),
  };
}

export function hasMarketplaceFilters(filters = {}) {
  const normalized = normalizeMarketplaceFilters(filters);
  return Boolean(
    normalized.brand || normalized.size != null || normalized.condition ||
    normalized.minPriceCents != null || normalized.maxPriceCents != null ||
    normalized.sort !== 'featured',
  );
}

export function marketplacePageCount(totalCount, pageSize) {
  const total = Number(totalCount);
  const size = Number(pageSize);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(size) || size <= 0) return 0;
  return Math.ceil(total / size);
}

// Pagination math for a known total (server search). Page is clamped into
// range when the total is known; totalCount may be null when unknown, in
// which case pageCount is null and hasNextPage is null (caller falls back
// to the limit+1 row probe).
export function marketplacePagination(totalCount, page = 1, pageSize = 24) {
  const size = Number.isFinite(Number(pageSize)) && Number(pageSize) > 0 ? Math.floor(Number(pageSize)) : 24;
  const total = totalCount == null || !Number.isFinite(Number(totalCount))
    ? null : Math.max(0, Math.floor(Number(totalCount)));
  const pageCount = total == null ? null : marketplacePageCount(total, size);
  let current = Number.isFinite(Number(page)) ? Math.max(1, Math.floor(Number(page))) : 1;
  if (pageCount != null && pageCount > 0) current = Math.min(current, pageCount);
  return {
    totalCount: total,
    page: current,
    pageSize: size,
    pageCount,
    offset: (current - 1) * size,
    hasPreviousPage: current > 1,
    hasNextPage: pageCount == null ? null : current < pageCount,
  };
}

export function marketplaceFilterOptions(items) {
  const brands = [...new Set(items.map((item) => item.brand).filter(Boolean))].sort();
  const sizes = [...new Set(items.map((item) => item.us_size).filter((size) => Number.isFinite(size)))].sort((a, b) => a - b);
  const conditions = [...new Set(items.map((item) => item.condition).filter(Boolean))].sort();
  return { brands, sizes, conditions };
}

export function applyMarketplaceFilters(items, filters = {}) {
  const brand = filters.brand && filters.brand !== 'all' ? String(filters.brand).toLowerCase() : null;
  const condition = filters.condition && filters.condition !== 'all'
    ? String(filters.condition).toLowerCase() : null;
  const size = filters.size === 'all' || filters.size == null ? null : Number(filters.size);
  const minPriceCents = filters.minPriceCents == null ? null : Number(filters.minPriceCents);
  const maxPriceCents = filters.maxPriceCents == null ? null : Number(filters.maxPriceCents);
  const priceOf = (item) => item.high_bid_cents ?? item.price_cents ?? Number.POSITIVE_INFINITY;
  const filtered = items.filter((item) =>
    (brand === null || (item.brand ?? '').toLowerCase() === brand) &&
    (condition === null || (item.condition ?? '').toLowerCase() === condition) &&
    (size === null || item.us_size === size) &&
    (minPriceCents === null || priceOf(item) >= minPriceCents) &&
    (maxPriceCents === null || priceOf(item) <= maxPriceCents));
  switch (filters.sort) {
    case 'price-asc': return [...filtered].sort((a, b) => priceOf(a) - priceOf(b));
    case 'price-desc': return [...filtered].sort((a, b) => priceOf(b) - priceOf(a));
    case 'size-asc': return [...filtered].sort((a, b) => (a.us_size ?? Infinity) - (b.us_size ?? Infinity));
    default: return filtered;
  }
}
