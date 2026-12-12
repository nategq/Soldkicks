# Phase 0: SoldKicks launch readiness

Status as of December 12, 2026: independent checkout stays paused.
Do not begin platform dashboard implementation before Phase 0 is cleared.

| Gate | Verified baseline | Required before launch |
| --- | --- | --- |
| Production | [Onboarding-only release](https://github.com/nategq/Soldkicks/pull/182), main commit `b672255c` | Preserve the paid-order routes and current Official Drops and bidding rules. |
| Ordinary seller | Live seller setup deployed, checkout intake paused. No matching live ordinary seller, order, or signed Stripe delivery found in the readback. | Confirm a real authorized seller record, exact Connect binding and signed event; no fake seller or live test charge. |
| Buy Now | Earlier protected Sandbox verified seller onboarding, listing changes, a $20 test checkout, the $1.40 application fee, one order and signed replay. | Host the current revision in Sandbox; verify the 49-state address pin, exact merchant and fee, refunds/disputes, and fulfillment. |
| Open for Bids | [Draft #183](https://github.com/nategq/Soldkicks/pull/183) verified policy and regression tests only. | Wire ordinary seller scoped consent/settlement and verify winner-only capture, one order, 7%, and replay/3DS/decline handling. |
| Live Room Auctions | Existing behavior preserved; #183's ordinary Express policy is not wired. | Verify the same ordinary seller can host and correctly settle a room in Sandbox, without modifying existing timers, rules or Official Drops. |
| Official Drops | Existing production route and behavior preserved; earlier smoke proved page load, not a new real payment. | Reuse unaffected exact evidence and run read-only live smoke plus targeted isolated regression with final candidate; never charge a real card for verification. |
| Carrier and release evidence | Signed 17TRACK test transport and Sandbox tracking submission verified; [draft #184](https://github.com/nategq/Soldkicks/pull/184) tests an isolated read-only evidence view. | Verify genuine matching pickup, against two orders for the same seller, then prove only eligible proceeds can release. A label alone is not pickup. |
| Payout control and cost | Direct Charges currently credit the seller balance. Current release-evidence code cannot move money. | Prove no seller-triggered standard/instant payout or schedule change can bypass the hold. Confirm actual fees/liability. Approve any material alternative before implementation. |
| Recovery and operations | Current and prior releases are identified; an earlier isolated recovery rehearsal is not evidence of current restore coverage. | Recheck usable recovery evidence, reconcile pending payments before rollback, and confirm beta shipping/tax and production change approval. |

Production release baseline: onboarding-only gate on, new checkout intake
paused. Preserve the 7% independent commission; Official Drops remain
separate. Treat signed carrier test receipt, database eligibility, and
real hosted payout as distinct proof types. See the [payout comparison and
reusable evidence](ordinary-seller-pickup-release-evidence.md).

The test-only historical pickup parser is not called by the webhook. It can
recover an exact same-carrier pickup from one signed later v2.4 snapshot; it
cannot infer pickup from delivery alone, overwrite a prior pickup, or clear
a hold. Production integration needs a genuine matching provider fixture and
an atomic write guarded by the current order, hold, registration and pickup
state. No new provider registrations are required for the local synthetic
checks. [17TRACK v2.4 reference](https://api.17track.net/en/doc).
