# SoldKicks storefront-only release

This checklist is for a reviewed release candidate after Draft PR #94. Do not promote the Draft #94 Preview as-is: its integration database and payment fixtures are test-only. The release must use the live SoldKicks database for real storefront data, leave existing Official Drops checkout enabled, and keep all independent seller money movement and onboarding off. No budget or account changes are part of this release.

## Rehearse before touching production

1. Compare the source migration prerequisites against the live schema. The live migration ledger uses applied timestamps that can differ from source filenames. Do not run a wholesale Supabase push or seed the live database from a Sandbox export.
2. Run only the reviewed additive schema in an isolated PostgreSQL/Supabase rehearsal, from a production-shaped baseline. Verify stock grouping, original individual listing purchases, role isolation, locale display, Live-vs-test spend, Library offers, and unchanged catalog identities. Use synthetic records only in the rehearsal. Do not use synthetic fixtures as production prerequisites.
3. Pass lint, type checking, the production build and regression suites. Separately verify the existing Official checkout path and that no production branch can run Sandbox checkout, collect independent payments, create a connected seller, or move payouts. An anonymous HTTP smoke test alone cannot verify a purchase.
4. Preserve the current Vercel Production deployment as primary rollback. Record protected names/definitions for any existing database objects the migration touches, along with inventory, catalogue, baseline policy and order counts. Keep the original production configuration unchanged. Never expose keys, credentials, customer records or signed Checkout links in artifacts or logs.

## Apply and stage, then promote

1. Reconfirm that SoldKicks is the target project and the live storefront is still on the recorded prior release. In the live DB, confirm the three existing owner drops CT8529-108 ($165), KI6822 ($49), KJ3051 ($69) are active and test transactions are absent.
2. Apply only the isolated-rehearsed, transactional migration bundle. Run the read-only validation after it succeeds. A successful migration alone is not permission to add fixtures, backfill unrelated records, replay feedback, copy objects from another project, or change live payment settings.
3. Stage the reviewed **production-targeted** Vercel deployment with automatic domain assignment disabled. Do not promote a Preview pointing at Sandbox. Verify the staged candidate uses the production database, does not enable seller onboarding or payout paths, and run `node scripts/storefront-release-smoke.mjs <staged-origin> --release` with supported access if the staging hostname is protected.
4. Run a signed-in check using an existing authorized account, never by adding a fake production buyer. Confirm that orders, save-card links and account access work, and the enhanced dashboard counts paid live purchases only. Verify the buyer can reach the existing Official checkout path without making a real charge or writing a synthetic production order. Verify one unit of availability for each existing individual pair. Never silently ship a size selector that cannot complete the size and quantity shown.
5. Promote only that verified deployment. Rerun the same smoke test on soldkicks.com and recheck the three SKU rows, zero test payment rows, and independent Connect gates. Do not describe mobile viewport emulation as a physical iPhone test.

## Rollback

Roll Vercel back to the recorded prior verified production deployment if critical verification fails. Leave newly added dormant schema in place unless a separate, specifically reviewed cleanup becomes necessary. Restore existing object definitions from the protected preflight snapshot only if they were actually modified and a confirmed regression requires it. Do not restore an entire old database over orders or other user data created after the release. Never delete photos, vectors, correction history, genuine accounts or transaction history.
