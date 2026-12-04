# Supplier fulfillment: private export and tracking callback

The Dropship Suppliers dashboard derives its queue from real paid dropship orders only. Only the independent seller who owns the order or the authorized administrator for Official Drops can export the order. A CSV contains the designated supplier, SKU, shipping recipient/address, quantity and the order reference. It does not include the buyer's email, card details, or account information. Send the export only to the designated supplier using your agreed private channel. This export does not place a supplier order, approve charges, or automatically transmit the buyer’s address.

If enabled, the CSV includes separate `tracking_callback_url` and `tracking_bearer_token` columns. Treat the token as a secret. The supplier should send this reference once carrier tracking is available:

- Method: `POST` to `tracking_callback_url`.
- Headers: `Authorization: Bearer <tracking_bearer_token>`, `Content-Type: application/json`.
- Body: `{"supplierOrderId":"YOUR-FULFILLMENT-REF","carrier":"UPS","trackingNumber":"1Z1234567890123456"}`. Supported values: USPS, UPS, FedEx, Other. Use real carrier tracking when shipping a real order.
- A `200` acknowledges the update. The same values can safely be retried on transient failures. An accepted shipment is never replaced by a different callback; contact SoldKicks if it needs correction.
- Tokens may be used for one order for 35 days. After expiry, re-export a still-eligible order, or enter tracking from the dashboard. Do not place the token in URLs, public pages, or logs.

Configure server-only `SUPPLIER_TRACKING_SECRET` (at least 24 characters), or the existing private cron secret is used with a purpose-specific signature. If neither is configured, the CSV export and manual shipment tools still work, but the callback fields are blank. Rotating the signing secret invalidates outstanding callback tokens. No third-party order API, automatic supplier spend or carrier polling is implied.
