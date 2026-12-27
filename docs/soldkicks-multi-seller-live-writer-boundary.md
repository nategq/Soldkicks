# Independent multi-seller live-writer candidate

The separate ledger records frozen buyer/card/consent/shipping evidence,
private admission, ordered bids (no entry hold: verified account, saved payment method and shipping only; only the winner is charged), an immutable
winner, and a durable original-Intent reservation. It selects the 7% fee
on the exact final bid. It does not write a public orders row, send money,
process a terminal event, start a broadcast, or mount an endpoint.

Keep this migration in review. The private intake switch starts false.
Even if toggled, the signed settlement attestation is hard-coded closed, so
paid publication, provider reservation, and Intent binding remain disabled.
Neither a Vercel environment change nor planting a database flag authorizes
money movement. The test fixture substitutes a local-only attestation to
exercise otherwise unreachable code. The proof-ingestion RPCs must be called
only from trusted mounted adapters that retrieve exact Stripe evidence on
the bound live connected account; never pass through browser-supplied proof.

The new stock fences leave unreserved items alone and reserve the exact
queued listing under lock. After a round publishes, the staged code never
releases stock, even when there are no bids. A separate reviewed, signed
paid/zero-capture/no-bid terminal bridge must handle terminal stock disposition;
do not disable a fence to restore inventory. Authoritative terminal processing,
same-Intent 3DS completion, receipt, alerts, admission app controls, and actual
provider-hosted verification remain separate release requirements.

Before any rollout, verify production-schema triggers, contention and lock
ordering with existing listing, order and room writers. Review every status,
including concurrent cancellation or late moderation. Do not replace the
existing single-pilot schema or alter existing standard checkout/Official Drops.
