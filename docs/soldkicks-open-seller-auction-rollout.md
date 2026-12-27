# SoldKicks open seller auction rollout

Base: production release 6c4b6ea. This branch makes no production configuration,
schema, webhook, or admission changes. Official Drops and legacy checkout stay
unchanged. No public paid bidding before the hosted Sandbox checks pass.

## 1. Self-service seller enrollment

Use the authenticated, verified marketplace profile, never an email allowlist.
Use Stripe-hosted onboarding for US sellers under the existing full-Dashboard
direct-charge arrangement; verify expansion to other countries separately.
Keep the existing consent and duplicate-account protections. Persist a private,
unique profile-to-connected-account binding with enrollment state and provider
provenance. Resume eligible existing connections rather than creating duplicates.
An account ID submitted by a browser is not proof of ownership. Reconcile
account.updated and re-fetch from Stripe before opening paid admission. Require an
active card capability, charges and payouts enabled, compatible account
configuration, and no blocking requirements. Listing and ordinary broadcasting
need not be tied to paid-auction eligibility.

## 2. Freeze the seller when an auction is prepared

In one database transaction, verify the listing, room and current signed-in
seller match the eligible binding, and persist the seller profile, connected
account and approved 700 basis-point commission on the round. Disallow changing
that binding; never fall back to the platform or another seller. The staged
routing policy evaluates eligibility only; it authorizes no payment writes.

Create buyer setup, holds and winner PaymentIntents in the frozen connected
account context. Move the 7% application fee to the SoldKicks platform via Stripe.
Payouts follow the connected account's Stripe payout schedule; do not add
platform-initiated transfers. Lock shipping and the price before claiming a
winner; preserve stable, account-scoped idempotency keys and unique order and
receipt constraints.

## 3. Multi-seller settlement and review

Resolve each job from private due-round data, not a global account. Scope every
provider call, winner authentication, reconciliation and exception review to the
frozen round and account. Seller ineligibility stops new bids and new charges;
it must not strand existing holds or prevent settlement of an already-captured
payment. Reconcile those using the immutable account and known intent only.
Verify Stripe signatures before using any event data; then match connected
account, mode, intent, round and amount. Handle retries, authentication required,
and ambiguous timeouts without another charge. Relist only after definitive
no-capture evidence. Resolve refunds from provider evidence without broadening
operator privileges or reading another seller's records.

## 4. Release gates

Build a protected Sandbox path that uses the same business logic without
production credentials. Test two sellers with different accounts and two buyers:
seller onboarding/resume and link uniqueness; timer, holds, 3DS recovery, signed
webhook, exact 7% fee, single charge/order/receipt, refund review, and replay.
Reject mismatches, inactive Stripe accounts, and cross-seller access. Verify
regular checkout and Official Drops are unchanged. Confirm the production
configuration with paid bidding still closed before opening public admission.

## Hosted acceptance evidence for the merge decision

Record the exact commit and protected Preview deployment. Use only the Stripe
Sandbox and the isolated SoldKicks Sandbox database. Check that each existing
test seller is explicitly mapped to the correct distinct enabled Stripe Sandbox
account before exercising Checkout. Do not reuse an exposed credential, copy
production credentials, weaken deployment protection, or send test events to a
production destination.

| Gate | Evidence required |
| --- | --- |
| Seller onboarding | Seller A and Seller B resume their own enrollment; a repeated request creates no additional account. |
| Account isolation | The same two buyers bid in both sellers' rooms; Stripe reports a distinct connected account for each winning payment; neither seller can read or settle the other round. |
| Settlement | Record one captured winner charge per round, no losing captures or authorizations (free bidding, no entry hold), exact 7% application fee, one linked paid order and a working receipt. |
| Authentication | Force a winner challenge in Stripe Sandbox and complete the same PaymentIntent; an abandoned or declined challenge must not produce a paid order. |
| Replay and exceptions | Observe successful signed webhook delivery and replay the genuine event; confirm one order, one charge, and the expected refund/review state without another payment write. |
| Production isolation | Confirm paid admission is still closed, existing pilot/legacy paths are unchanged, and Official Drops are unaffected. |

## Current integration boundary

The open-seller onboarding route and page target a protected Sandbox Preview,
not production. The staged room and settlement modules do not replace the
deployed single-pilot endpoints. In particular, the canonical claims writer
still requires the pilot account, and the existing admission, hold and 3DS
confirmation writers still depend on the pilot room/actor authorization.

The next runtime change must introduce multi-seller writer proofs or a separate
versioned write lane for these invariants, rather than removing the legacy
checks. Then connect the private due-round scheduler, Checkout, 3DS,
verified Stripe events and order/refund handling to that same lane. The shared
Sandbox is verified to lack the canonical auction settlement tables; do not
point the Preview to the production database to bypass this gap.

## Staging status

The existing SoldKicks Sandbox now has only the closed test enrollment schema
(two RLS tables, three service-only RPCs, no roster and no enrollment rows).
No payment writer, secret, account bind, or paid admission was installed.
Do not infer that an enabled Stripe test account is owned by a particular app
profile from its display name or email. Verify the existing connection from
provider and application records before using it; never substitute another
account or edit the existing legacy Stripe link.

The production onboarding handler is separately opt-in, with a dedicated live
Stripe key, verified session, and a closed database flag by default. It must not
be opened based on Preview smoke tests. The new Sandbox worker, webhook and
winner authentication HTTP handlers only run against the exact protected
Preview, test-mode Stripe, and the separate settlement RPCs. Until those RPCs
and their auth proofs are installed in Sandbox, every payment remains blocked.

## Requested two-seller rehearsal identities

Only in the isolated SoldKicks Stripe/Supabase Sandbox:
- Seller A: `nathangilgar@gmail.com`, keep the existing first test connected
  account and do not displace its current profile binding.
- Seller B: `nategq@gmail.com`, reuse the existing second test connected
  account; do not create a new Stripe account for the rehearsal.

Before linking, check the authenticated user and profile in the exact Sandbox,
confirmed email, account identity/readiness under the test platform, and
one-to-one binding uniqueness. Never infer an existing binding from the same
email used in Production or copy a production user record. If a named test
profile is missing, or a target account is already linked to another profile,
stop that binding and retain the existing data. These specific test fixtures
are not the production enrollment process: production derives the profile from
the verified session and binds the account returned by Stripe automatically.

Current Sandbox readback: the exact Seller B email has neither an Auth user nor
an Auth identity; the exact Seller A profile is unconfirmed and is not the
profile already linked to the first test connected account. Do not reassign
that legacy fixture, auto-confirm an email, or create duplicate Stripe
accounts as a workaround. No live seller bindings were edited.

### Dedicated Sandbox fixtures supersede the earlier email plan

Do not use either of the owner's regular email addresses. A verified existing
dedicated Sandbox host matches the Stripe test account metadata's profile ID;
it does not carry the newer onboarding-scope marker required by the import
guard, and the protected settlement fixture still excludes that legacy account.
Do not loosen these checks or change the old link. A separate synthetic Seller B
Auth and marketplace profile has been created in Sandbox only; it has no Stripe
account attached. Existing synthetic buyer profiles were left unchanged.

The new scheduler, account-scoped worker, 3DS and read-only refund endpoints are
staged. The production writer candidate intentionally returns no attestation
until the signed terminal/order and inventory disposition bridge has been
reviewed. No production cron registration is part of this stage.
