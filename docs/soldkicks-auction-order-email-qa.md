# Isolated owner-only auction mail validation
This harness uses the shared purchase-notice factory and renderer against one
existing paid Sandbox order. It is not a general Preview sender, does not send
automatic production mail, and must not be enabled on a production deployment.

1. Apply the release-candidate mail ledger only to isolated SoldKicks Supabase
   after the signed winner-order ledger exists. Choose one paid Sandbox order
   with distinct synthetic buyer and seller, exact outbox rows, and confirmed
   Stripe test payment. Never copy a live order into Sandbox.
2. Verify the existing SoldKicks Resend free quota and domain. Use a freshly
   generated, sending-only API key scoped to soldkicks.com and held only in
   Sensitive Preview environment settings for soldkicks-auction-winner-charge.
   Do not move or reuse a production or SixthHost key. Keep standard Preview
   RESEND_API_KEY as disabled-soldkicks-direct-qa-no-mail. No broad mail flags.
3. Configure the harness with SOLDKICKS_QA_ORDER_EMAIL_ENABLED=true, isolated
   order and actor IDs (SOLDKICKS_QA_ORDER_EMAIL_ORDER_ID, _BUYER_ID, _SELLER_ID),
   new _RESEND_KEY, 32 random bytes encoded in lowercase hex for _TOKEN, the
   owner's explicitly authorized single Gmail base address SHA-256 in
   _INBOX_SHA256, and two distinct plus aliases _BUYER_TO and _SELLER_TO using
   +soldkicksqa... on that exact mailbox. Never include a recipient in an HTTP
   body, logs, source, support ticket, or speculative message.
4. Invoke the protected Preview POST /api/sandbox/auction-winner-charge/order-email-qa
   once, empty body, bearer token header, ordinary protected Preview access.
   No charge is created. Keep the exact deployment and environment unchanged
   while reconciling a network outage: the durable payload fingerprint fences
   changed values, and retry only with the same provider idempotency key for
   up to 12 hours, well within the provider's 24-hour retention.
5. Provider acceptance plus Gmail inbox delivery are distinct. Search the
   verified owner Gmail for the two exact aliases and SANDBOX QA marker, and
   verify sender DKIM, the corresponding buyer/seller subjects, and correct
   Preview links without a bypass credential. Query service-side ledger for
   acceptance counts, never addresses. Verify replay returns already_accepted
   without another send. Disable the flag, revoke the dedicated Resend key,
   remove only the temporary branch config, and do not re-send automatically.
