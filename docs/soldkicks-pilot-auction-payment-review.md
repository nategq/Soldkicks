# Scoped SoldKicks pilot capture operator (dormant)

The existing primary owner/admin keeps the same global permissions. A separate
scoped grant allows that owner to review only quarantined captures billed to the
approved pilot merchant and record an existing, independently verified, full
refund. The merchant remains the separate legal seller and Stripe account
holder; the merchant sign-in is not a capture operator. This role cannot issue
refunds, pay out, release inventory, authorize shipping, relist, or activate
auctions. There is no public link.

Apply only with explicit release approval in the exact SoldKicks production
database and after the quarantine resolution migration. The migration does not
enroll a user. The role uses the pinned primary owner UUID, the owner’s distinct
existing email-confirmed Auth identity and privately enrolled normalized email,
and the exact Stripe pilot account and separately consented merchant UUID.
Never commit an owner's or merchant's email or disclose it in the API response.

A trusted database operator must independently verify the exact owner email
against the existing confirmed Auth row, that the configured owner/admin UUID
is unchanged, and that the distinct merchant binding is consented and eligible.
In one transaction insert that immutable owner actor, the pilot merchant
account, and the verified email into the private `paid_capture_operators` table.
Verify `soldkicks_auction_is_pilot_capture_operator(actor_id,email)` returns true
and rejects the merchant actor before committing; otherwise roll back.

With separate approval, enable only
`SOLDKICKS_DIRECT_AUCTION_PILOT_OPERATOR_REVIEW` in the exact Production project
and use the dedicated restricted read-only
`SOLDKICKS_DIRECT_AUCTION_OPERATOR_STRIPE_READ_KEY` for account, PaymentIntent,
Charge, and Refund reads. The primary operator opens
`/sell/auction-payment-review` while signed in. Verify the empty queue without
creating any incident or payment. Verify the merchant login cannot open it.
The owner’s unrelated admin access must not change. The screen is a pull queue,
not an outgoing alert; keep the on-call escalation requirement.

To revoke, turn off the pilot-only gate and remove only the exact primary
owner's scoped row from `paid_capture_operators`. Leave audit records, frozen
inventory, global admin permissions, and Stripe merchant settings intact.
