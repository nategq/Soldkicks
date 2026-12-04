# Preview-only marketplace release gate

A seller-entered tracking number, buyer email, shipping label creation, or supplier callback is not proof for transfer release. A trusted carrier-event bridge must normalize an actual carrier scan and sign its raw request. This implementation does not configure a carrier account, pay a provider, change a payout schedule, or initiate a bank payout.

## Disabled by default

Both endpoints return 404 without all required server variables and VERCEL_ENV=preview, STRIPE_MODE=test, MARKETPLACE_PREVIEW_TRANSFERS=enabled, and MARKETPLACE_PREVIEW_CARRIER_RELEASE=enabled. The worker also needs the isolated executor's validated sandbox Stripe key and approved destination IDs. No scheduler is installed. Do not schedule requests until the trusted provider, sandbox charge, and manual payout verification pass an end-to-end test.

- MARKETPLACE_PREVIEW_CARRIER_PROVIDER: lowercase identifier for the one trusted bridge.
- MARKETPLACE_PREVIEW_CARRIER_SECRET and MARKETPLACE_PREVIEW_RELEASE_WORKER_SECRET: separate server-only secrets, at least 32 characters.
- MARKETPLACE_PREVIEW_RELEASE_POLICY: defaults to delivery-grace. Set accepted-scan to use an accepted carrier scan instead. A shipping label alone does not qualify.
- MARKETPLACE_PREVIEW_DELIVERY_GRACE_HOURS: defaults to 48; whole hours 1 to 168. Evidence is held if it is stale, future, mismatched, adverse, disputed, or refunded.

## Provider contract

POST JSON to /api/marketplace-preview/carrier-events. Fields: provider, eventId, orderId, carrier, trackingNumber, status, occurredAt. Send no buyer information. Use USPS, UPS, or FedEx, the exact saved tracking number, an immutable vendor event ID, and a UTC RFC 3339 timestamp. Supported statuses: label_created, accepted, in_transit, delivered, exception, returned, and canceled.

Sign exact body bytes with HMAC-SHA256 over soldkicks-carrier-attestation-v1.<UnixSeconds>.<rawBody>. Set X-SoldKicks-Carrier-Timestamp to that integer and X-SoldKicks-Carrier-Signature to v1=<lowercase hex>. The envelope is valid for five minutes. An exact event replay returns 200. A conflicting reuse, wrong shipment, or ineligible order returns 409. The bridge authenticates genuine carrier events upstream; the adapter does not contact carriers directly.

## Optional sandbox schedule provisioning

The internal helper configurePreviewManualPayoutSchedule(destination, 'configure-approved-sandbox-recipient-manual-payouts') is callable by trusted operator tooling only, never through a public route or during release. It additionally requires MARKETPLACE_PREVIEW_ALLOW_SCHEDULE_CONFIGURATION=enabled, verifies the sandbox platform and explicitly allowlisted test recipient, changes only that recipient's payout interval when needed, and reads it back. The flag is not set by this code. Never use it on the platform account or an unapproved recipient.

## Worker

POST to /api/marketplace-preview/releases with the worker Bearer secret. A request reconciles a bounded batch and returns counters only. The worker verifies the persisted sandbox order, approved allocation, and exact captured Stripe source charge. It looks up each connected account's actual Balance Settings and requires payments.payouts.schedule.interval=manual. The worker will not call Stripe's payout API, and each transfer references its own source charge. A failed read, unconfigured provider, or mismatch holds the order. Live use is unsupported. Before a real-world rollout, build dispute/refund reversal reconciliation and review it with Stripe.

Delivery-grace also requires a distinct, fresh carrier acceptance or in-transit scan for the same shipment at or before the delivery scan. A delivery-only update never qualifies.
