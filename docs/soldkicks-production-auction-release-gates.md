# SoldKicks production auction release gates

This changeset is dormant. It does not authorize real-money bidding, use live test cards, deploy a Supabase migration, or register a cron job.

## What is already demonstrated

- Hosted isolated Stripe rehearsal: exact Preview commit `325f174c09a398e9d61eaaa0a142a6d3dca84d84`. Both buyers returned before the clock. Both $10 test authorizations canceled with $0 captured. The highest bid generated a single $22 Sandbox payment, one order and a buyer-authorized receipt. The signed event replay returned duplicate/no award and the order counts were unchanged.
- Production seller readback: confirmed profile and one exact private enrollment for the approved US Standard connected seller ending `dwFPCm`. The ordinary marketplace profile is not enrolled into the legacy payments lane. Do not toggle its legacy seller flag or fall back to the platform account.
- Cutover checks are separate: provider routing and capabilities may be read live without a charge. Test cards and signed test events belong only to the independently isolated Sandbox deployment and schema.

## Before promoting/enabling

1. Audit migration order and prerequisites against the production schema. The private auction claims, stock reservation, exact room/round writer, signed terminal/order handoff, read-only scheduler selector, and receipt binding must run on the same candidate. A protected Preview must never point at production data for payment tests. Do not reuse the rehearsal ledger as a production migration.
2. Complete the production buyer SetupIntent and consent path, private pilot-host prepare/start path, and release-only authenticated bid path. Public room/chat remains free. The browser must never call the worker route or supply the Stripe account, card IDs, winner or amount to settlement.
3. Run all hosted scenarios on the intended code with a reviewed, test-only composition of the same app and a test-only Supabase/Stripe destination: two ready buyers before countdown, canceled $10 holds, one highest charge, order, receipt, replay, auth-required and definitive failure/no-capture, and restart without ending the stream. No claiming this gate from in-memory mocks or the earlier #138 rehearsal.
4. Verify production database recovery evidence remains valid, grant only necessary service privileges, and apply only reviewed additive production SQL. Keep mode disabled and do not create real test orders. Verify exact pilot enrollment and live Standard card/payout capability using provider reads; assert the worker key owns the expected platform and the connected account comes from the frozen round along with the binding.
5. Register no recurring worker until its cadence, seat plan and spending are approved. Dispatcher GET is authenticated by `CRON_SECRET`, accepts no selectors, and reads at most three due mapped pilot rounds. Single-round worker POST uses its separate worker secret. Verify mode reads only; it does not construct a Stripe provider. Leave signed live webhook drain off until the exact destination and restricted read key are verified; once carrying live in-flight charges, consider verified webhook drain independently before shutting it down.
6. Verify exact production deployment SHA, endpoint status, receipts visibility, and rollback while real-money mode is off. Enable only the approved pilot and only after both hosted test and production routing checks pass. Do not promote merely because a branch build is Ready.

## Stop/rollback

Disable bid admission and the worker first, stop scheduling new rounds, preserve frozen bids/claims and the audit trail, and reconcile pending INTENTs with Stripe. Keep verified terminal drain available only for already-bound attempts as appropriate; do not automatically retry a charge, relist a pending authorization or delete a paid mapping.
