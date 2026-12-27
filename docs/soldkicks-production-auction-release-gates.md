# SoldKicks production auction release gates

This changeset is dormant. It does not authorize real-money bidding, use live test cards, deploy a Supabase migration, or register a cron job.

## What is already demonstrated

- Hosted isolated Stripe rehearsal: exact Preview commit `325f174c09a398e9d61eaaa0a142a6d3dca84d84`. Both buyers returned before the clock. Both $10 test authorizations canceled with $0 captured. The highest bid generated a single $22 Sandbox payment, one order and a buyer-authorized receipt. The signed event replay returned duplicate/no award and the order counts were unchanged.
- Production seller readback: confirmed profile and one exact private enrollment for the approved US Standard connected seller ending `dwFPCm`. The ordinary marketplace profile is not enrolled into the legacy payments lane. Do not toggle its legacy seller flag or fall back to the platform account.
- Cutover checks are separate: provider routing and capabilities may be read live without a charge. Test cards and signed test events belong only to the independently isolated Sandbox deployment and schema.

## Before promoting/enabling

1. Audit migration order and prerequisites against the production schema. The private auction claims, stock reservation, exact room/round writer, signed terminal/order handoff, read-only scheduler selector, and receipt binding must run on the same candidate. A protected Preview must never point at production data for payment tests. Do not reuse the rehearsal ledger as a production migration.
2. Complete the production buyer SetupIntent and consent path, private pilot-host prepare/start path, and release-only authenticated bid path. Public room/chat remains free. The browser must never call the worker route or supply the Stripe account, card IDs, winner or amount to settlement.
3. Run all hosted scenarios on the intended code with a reviewed, test-only composition of the same app and a test-only Supabase/Stripe destination: two ready buyers before countdown, no entry hold or authorization for any bidder, one highest (winner-only) charge, order, receipt, replay, auth-required and definitive failure/no-capture, and restart without ending the stream. No claiming this gate from in-memory mocks or the earlier #138 rehearsal.
4. Verify production database recovery evidence remains valid, grant only necessary service privileges, and apply only reviewed additive production SQL. Keep mode disabled and do not create real test orders. Verify exact pilot enrollment and live Standard card/payout capability using provider reads; assert the worker key owns the expected platform and the connected account comes from the frozen round along with the binding.
5. Register no recurring worker until its cadence, seat plan and spending are approved. Dispatcher GET verifies a short-lived signature from the dedicated `SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET`, accepts no selectors, and reads at most three due mapped pilot rounds. Single-round worker POST uses its separate worker secret. Verify mode reads only; it does not construct a Stripe provider. Leave signed live webhook drain off until the exact destination and restricted read key are verified; once carrying live in-flight charges, consider verified webhook drain independently before shutting it down.
6. Verify exact production deployment SHA, endpoint status, receipts visibility, and rollback while real-money mode is off. Enable only the approved pilot and only after both hosted test and production routing checks pass. Do not promote merely because a branch build is Ready.

## Stop/rollback

Disable bid admission and the worker first, stop scheduling new rounds, preserve frozen bids/claims and the audit trail, and reconcile pending INTENTs with Stripe. Keep verified terminal drain available only for already-bound attempts as appropriate; do not automatically retry a charge, relist a pending authorization or delete a paid mapping.

## Single paid-pilot release: application and cutover

The primary owner signs in to present and review, but the separate approved
merchant ending `dwFPCm` remains the seller of record for pilot lots, rooms,
orders and settlement. The server-side delegation gives no unrestricted access
to either profile's listings, private orders, Official Drops or legacy payments.
The original platform owner's Admin permissions and payout settings are unchanged. Production
auction preparation requires at least one verified buyer with saved card and
locked shipping. The older two-invite Preview roster is unchanged. Viewer
registration and free room/chat access do not authorize a bid.

- Apply only the new paid-pilot admission, room fence, entry-hold recovery,
  winner authentication, and scoped capture-operator candidates after verifying the
  live Supabase project and previously installed settlement candidates. The
  newer candidates do not remove any legacy trigger. Leave the canonical
  `paid_pilot_admission` switch closed, and keep `soldkicks_pause_new_bids` enabled
  always on legacy bids. Do not reapply the existing sixteen migrations.
- Enroll the verified primary owner as presenter in `paid_pilot_host_delegates`
  and separately as exception reviewer using the capture-operator runbook. Pin
  the same existing verified Auth email privately in both grants. The payout
  and order ledger must still resolve to the existing consented merchant.
  Confirm the owner retains only their existing Admin privileges and that the
  old test login cannot host or review; neither account can bid in the pilot.
- In SoldKicks Production only, independently scope the buyer, worker,
  winner-auth, reconciliation, and operator Stripe credentials and verify
  ownership/permissions. Keep the shared legacy Stripe mode unchanged. Use the
  separate signing secret for the existing live Connect endpoint
  `we_1UkSwCL3kS8Xmdg8d47lVtCs`. Keep `account.updated` and add
  `payment_intent.succeeded` and `payment_intent.canceled` only after the live
  route and its prerequisites are deployed; do not route sandbox signatures or
  trust user-supplied payment state. The app can settle only tracked winner
  Intents, never the entry holds or unrelated payment traffic.
- Use the dedicated Supabase scheduler, not a Vercel minute job. Check a
  scheduled round without browser participation, the fixed worker host, and
  existing-plan capacity. The authenticated worker processes
  bounded due-round and hold-cleanup batches, not browser-selected charges.
  Follow the [scheduler cutover](soldkicks-pilot-pgcron-scheduler.md) to verify
  the private direct HTTPS path before scheduling the job.
  Check signed delivery via the exact existing Stripe destination and verify
  same-Intent 3DS, winner/fee/order/receipt, zero-capture hold release and replay
  on the intended release before opening paid admission. Earlier Preview
  evidence and SDK signed fixtures are not hosted delivery.
- Enable only the canonical pilot admission row after all go checks; there is no
  reason to lift the legacy bid pause. To stop admitting bids/rounds without
  losing payment truth, set that one row to closed. Preserve terminal
  processing and winner bank-auth access for original in-flight payments.
  Escalate ambiguous/captured transactions for supervised review; never retry
  with a replacement Intent or release inventory merely because of elapsed time.

Readiness is the exact Vercel production deployment, not a local passing suite.
No real customer payment or bank authorization should be used as a smoke test.
