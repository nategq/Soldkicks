// Homepage "Find your favorites" link wiring (integration continuation §2).
//
// Legacy hrefs are byte-identical to the pre-Phase-12 homepage while the
// server-search gate is off: brand links carry only `brand` (routed to the
// legacy shop view) and the budget link carries `budget=under-150`.
// Only when the gate is explicitly on do the links emit the Phase 12
// full-catalog search parameters (`tab=sneakers` plus `brand` / `maxPrice`),
// which parseMarketplaceParams/marketplaceHref in marketplace-browse.ts
// already understand. The gate must stay off until the candidate
// `marketplace_search_items` RPC is applied (see marketplace-browse.ts);
// turning it on early would send shoppers to a search that cannot run.

export function marketplaceServerSearchEnabled(env = process.env) {
  return env?.SOLDKICKS_MARKETPLACE_SERVER_SEARCH === 'enabled';
}

export function homepageBrandHref(brand, serverSearch = false) {
  if (!serverSearch) return '/marketplace?brand=' + encodeURIComponent(brand);
  return '/marketplace?' + new URLSearchParams({tab: 'sneakers', brand: String(brand)});
}

// Legacy "Under $150" means strictly below $150.00 (under150PriceFilter in
// discovery-filters.ts), so the server-search form caps at $149.99 rather
// than $150 to keep the same result set.
export function homepageBudgetHref(serverSearch = false) {
  if (!serverSearch) return '/marketplace?budget=under-150';
  return '/marketplace?' + new URLSearchParams({tab: 'sneakers', maxPrice: '149.99'});
}
