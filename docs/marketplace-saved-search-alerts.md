# Marketplace saved-search alerts (gate-closed)

Pure matching policy in `src/lib/marketplace-saved-search.mjs`
(types in the adjacent `.d.mts`, tests in
`tests/marketplace-saved-search.test.mjs`). No SQL, email, payment,
design, or logo change; $0. Nothing alerts until the owner sets
`SOLDKICKS_SAVED_SEARCH_ALERTS_ENABLED=enabled` **and** a worker is wired
as below — the gate is checked inside `shouldAlertSavedSearch`, so a
wired worker still cannot alert while it is closed.

## What it does

- A saved search reuses the browse filter vocabulary
  (`marketplace-filters.mjs`): brand, exact size, condition, and a price
  range (dollar params like `maxPrice=149.99`, or integer cents), plus a
  free-text query matched token-by-token against brand / model / colorway
  / main color / condition, with style codes compared
  punctuation-insensitively (`dd1391100` and `DD1391` both find
  `DD1391-100`). An empty search is `usable:false` and matches nothing.
- Buy Now and timed auctions both match. For a timed auction the
  effective price is the current high bid once bidding starts, ended
  auctions never match, and auctions ending within an hour are flagged
  `endingSoon` for digest ordering.
- Inactive, moderated, paused-search, wrong-type, and the buyer's own
  listings never match. Matching compares seller-entered listing fields
  only; it says nothing about authenticity.
- `shouldAlertSavedSearch` is the anti-spam decision: first match alerts,
  a repeat alerts only on a real price drop (≥5% **and** ≥$5 below the
  last alerted price), and a per-buyer daily cap (default 10, max 50)
  bounds volume. `savedSearchAlertKey` is the ledger dedupe key;
  `rankSavedSearchMatches` orders a digest ending-soon first.

## Wiring (future, owner-gated)

1. Persist saved searches + an alert ledger (`alert_key`, last alerted
   price, alerted-at) — new SQL, only after the verified-backup gate
   that already blocks release-candidate SQL.
2. A worker beside `marketplace-event-worker.ts` loads active saved
   searches and newly-live / price-changed listings, applies
   `matchSavedSearch` + `shouldAlertSavedSearch`, and sends survivors
   through the existing `notifyMarketplace` path with
   `kind:'saved-search-match'` and `eventId` = the alert key (the notice
   key already dedupes on user/kind/event).
3. UI: "Save this search" on the existing marketplace filters (no layout
   or branding change), reusing `normalizeSavedSearch` for validation.

Owner inputs before enabling: confirm the daily cap default, digest vs
immediate delivery, and email-only vs in-app. Sole proprietor operation
is unaffected; no LLC or new spending is involved.
