# SoldKicks direct auction release gates (PR #150)

This draft remains dormant. A successful Next.js build or test fixture is not evidence of a payment rehearsal. Keep bid payments off until the exact release commit has a hosted Sandbox run and the independently approved live configuration has been verified.

## Hosted test requirements

- Record the immutable protected Preview deployment URL, Git SHA, Sandbox Supabase project, Stripe Sandbox platform, and connected test seller. Confirm the three signed-in actors belong to the Sandbox; do not modify the account identities or use real buyer addresses.
- Confirm both test buyers launch Stripe-hosted card setup and return to the same room. Verify both have individually confirmed their fictional shipping address before opening the clock. Check the seller room displays two ready buyers. Preserve the broadcast while the round changes state.
- On separate fresh rounds, exercise winner success, a definitive decline after initial verification, and an issuer requiring authentication on the winner payment. Use Stripe's official Sandbox fixtures. If the proof ends in an ambiguous or authentication-required state, keep the round claimed: do not charge another bidder, make an order or free the item for resale.
- For success, record the winning amount, exact fee in cents (7%, rounded once), correct connected account, zero captured from verification holds, one successful winning PaymentIntent, one paid order and one winner-only receipt. Verify the application uses the actual signed delivery and Stripe's current intent and charge, not a client success callback.
- Replay the same signed event and trigger a worker retry on the same round. Read back charge and order counts; confirm the same receipt and no extra order or charge. Confirm a signed canceled intent with zero captured can release the item without stopping the stream; a failed-attempt notice alone must not do this.
- Confirm existing fixed-price and Official Drops are unaffected using existing approved verification paths. Remove temporary provider access and confirm test routes cannot be reached in production.

## Production read-only checks before approval

- Verify the authenticated SoldKicks profile selected in the private pilot binding against the live Standard connected seller Stripe account ending in **dwFPCm**. Do not add the seller to legacy or owner privileges.
- Confirm the build, production database RPCs and required live trigger attestation are present while all writes remain off. Bind the scheduler and the signing destination to the same approved seller workflow. Compare restricted key ownership on the Stripe platform and verify a signed delivery via the intended configuration before any paid release.
- Do not infer routing from account eligibility. A connected account may be enabled while the production worker and signed destination are absent. Never submit a live card or a live charge just to test a gated release.
