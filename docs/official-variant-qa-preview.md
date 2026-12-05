# Official Drops multi-size checkout on Draft #94
This is the isolated **QA flow only** ported from Draft #93. It leaves regular fixed-price Checkout, seller tooling, the marketplace commission and all camera code unchanged. Draft #93 remains the staging branch for production-capable storefront group browsing and variant stock editors. Neither flow is authorized for production.
 
## Existing database only
The exact SoldKicks Sandbox `uorfkmptxsgwdkezacyc` already has the variant tables, fixture inventory and the `reserve_official_variant_sandbox_checkout` RPC. No SQL is required for this port. The existing [Draft #93 Sandbox migration](https://github.com/nategq/Soldkicks/blob/78b73873fcbcd7d044c47aab1c7775e17c613e42/supabase/sandbox-migrations/20261205000700_official_variant_checkout_sandbox.sql) changes an order-shape constraint and must not be replayed or executed on production. `tests/official-variant-checkout-sandbox.sql` is the rollback-only original proof for a disposable database with #93 migrations, not a live acceptance test.

## Activate only after checking branch connection
The route responds only on the hosted Vercel Preview for branch `soldkicks-smartscan-autoscan`, with the existing isolated Supabase URL and these branch-scoped settings:
- `STRIPE_MODE=test` and `OFFICIAL_VARIANT_SANDBOX=enabled`.
- `OFFICIAL_AUCTION_SANDBOX_DATABASE_REF=uorfkmptxsgwdkezacyc` and `OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM=acct_1UhOA1LgC2aFSiLC`.
- Sensitive server-side `SUPABASE_SERVICE_ROLE_KEY` for that Supabase project and `OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY` for that Stripe test account. Reuse the correct branch-only secret where available; do not print secrets, copy live keys or enable a legacy global Stripe flow.
- `VERCEL_URL` and `VERCEL_BRANCH_URL` are Vercel system variables; direct QA must use one of those HTTPS origins. Unknown hosts, non-preview deployments, other databases, live/wrong accounts, and unconfirmed or non-fixture profiles cannot run this route. Runtime verifies the Stripe account and mode before any stock reservation.

## Verify actual Stripe Sandbox
Sign into the dedicated branch as a confirmed synthetic QA buyer. Open `/official-variant-sandbox`. Choose a size and two units of the same fixture. Use only a Stripe test card and fictional address on Stripe’s hosted page. Back in Preview, verify the bound order; confirm the other size’s stock did not change and recheck to confirm replay safety. Then reserve the other size and expire the unpaid test order; confirm only that size restores once. This flow uses dedicated QA-only Stripe metadata and the explicit status verification button; it does not route to the generic checkout webhook, email, fulfillment, transfers or payouts. Existing v1 QA orders from #93 should only be reopened in their original branch.

Unsetting `OFFICIAL_VARIANT_SANDBOX` disables the page and API. To retire an active QA run, first reconcile any open test Checkout session from the same branch and then disable the flag. Do not delete orders or change real inventory.
