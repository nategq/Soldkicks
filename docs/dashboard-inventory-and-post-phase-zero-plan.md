# SoldKicks dashboard inventory and plan (read-only)

Source baseline: production main commit b672255c. This maps code and data
boundaries, not signed-in production behavior. Do not start dashboard
implementation until Phase 0 clears. Keep the original logo and palette.

| Area | Reuse | Boundary and proposed navigation |
| --- | --- | --- |
| Buyer Dashboard | [Profile](../src/app/profile/page.tsx), BuyerDashboardSurface, Purchases, SavedItems, BuyerShops, BuyerFeedSettings, [Vault](../src/app/profile/sneaker-vault/page.tsx), [Mail](../src/app/profile/mail/page.tsx), existing buyer-scoped orders, bids, my_buyer_total_spent and marketplace profile/restrictions reads. | **Overview, Shopping, Collection, Community, Discover, Account.** [Ordinary orders](../src/app/orders/ordinary/page.tsx) have a separate buyer/mode-scoped read. Do not mix them into legacy spend until reconciled. |
| Seller Studio | [Seller dashboard](../src/app/sell/page.tsx), seller drawers and inventory tools, seller_order_addresses, my_storefront_stats, [ordinary onboarding and inventory](../src/app/sell/ordinary/page.tsx), [Live Studio](../src/app/sell/studio/page.tsx), scheduled shows and public storefront. | **Overview, Listings, Live Studio, Orders & Shipping, Finances, Storefront, Account & Messages.** Ordinary Express readiness doesn't grant legacy seller or auction-host permissions. Keep address reads limited to the seller's own authorized orders. Don't start seller provider sync merely to render a menu. |
| Owner/Admin Control Center | [Admin](../src/app/admin/page.tsx), [confirmed-user authority](../src/lib/soldkicks-admin-access.mjs), admin_metrics, existing Overview, DropWatch, Releases, Marketplace & Orders, Users & Settings, and Moderation tabs. Reuse DropWatch photo queue, admin users directory, support views and room tools. | **Overview, Marketplace & Auctions, Users & Sellers, Community & Support, Discovery, Finance & System Health.** Keep owner APIs private. A failed metrics read is unavailable, not zero. Existing capped queries are not all-time totals or financial reconciliation. |

## Boundary checks before implementation

- Existing [DashboardStudio](../src/components/DashboardStudio.tsx) and
  [preference store](../src/lib/dashboard-studio-store.ts) already support
  buyer/seller workspace settings and apply account-scoped database access.
  Reuse them alongside DashboardDrawer and SellerDrawer instead of creating
  replacement routes or broadening access. Admin preferences must not use
  a seller's state.
- Signed-in community text and listing sharing are wired. Chat photo uploads
  remain Sandbox-gated; the Production photo access RPCs are not installed.
  [Community moderation](../src/app/admin/community/page.tsx) is an owner tool;
  a chat kick is not a whole-site ban.
- Keep [Footwear Library](../src/app/library/page.tsx) server-brokered.
  Public /scan and seller SmartScan have separate APIs; prove parity before
  claiming all entry points share the same behavior.
- [DropWatch](../src/app/releases/page.tsx), [Catalog](../src/app/admin/catalog/page.tsx)
  and existing [DropWatch admin](../src/app/admin/dropwatch/page.tsx) routes should
  move behind links first. Preserve quota and provider safeguards.
- [Phase 0 readiness](ordinary-seller-launch-checklist.md) remains the hard gate.
  Current ordinary onboarding is distinct from legacy Seller Setup, and
  ordinary storefront/Live Room settlement is unverified. Official Drops,
  existing timers and bid/payment rules must not be changed by navigation.

## After Phase 0 clears

1. Wrap existing routes with an accessible collapsible sidebar, compact mobile
   drawer and focused panels. Keep ordinary and legacy entry points clearly
   labeled. Show real loading, failure, and empty states.
2. Move one dashboard area at a time; reuse scoped actions and data sources.
   Do not change database roles, payment settings, or financial routes for layout.
3. Verify desktop/mobile and direct navigation as guest, buyer, ordinary
   seller, legacy seller, eligible host and owner. Check cross-account
   isolation, admin APIs, notification visibility, keyboard use and data
   accuracy. Run payment regressions only for paths the work changes.
