# SoldKicks size inventory release

The buyer selects one exact Men’s/Women’s US/EU size per checkout and a quantity within the stock and existing order-value limit. Each size is a locked inventory lot; the product group is one storefront card. Checkout reserves stock before redirect, snapshots units and unit price, and returns the stock on expiration without changing other sizes. Existing one-size listings and Stripe mode policies are unchanged. Independent listings use the same size editor but do not accept live payments.

The Admin estimate is per size in USD. Enter the fresh item ask, all vendor fees, both shipping legs if routed through Queens, and sourcing tax. It computes the greater of a 25% markup and the estimated $35 per-pair standard domestic-card contribution floor, rounded up to a whole dollar. Never recast that as guaranteed net profit. Actual fees, buyer-tax processing, returns, acquisition changes, chargebacks and other expenses are outside the estimate. The calculator does not create or update a listing.

## Release order

1. Apply the variant migrations after the live footwear sizing migration in a disposable database loaded with current policies; confirm RLS, competing reservations, single-size compatibility, expiry replay, and stock visibility.
2. Complete the grouped checkout lifecycle with a dedicated Stripe Sandbox, including a successfully paid order, an expired order, duplicate provider events, and receipt quantities. An isolated database and provider test account are required; CI mocks and local PostgreSQL tests are not substitutes. Do not run a real payment, invent inventory, or connect the preview to production data for the fixture test.
3. Apply the two reviewed additive migrations before deploying code that selects the new columns. Keep `LISTING_VARIANTS_ENABLED` off for new listings until the end-to-end check passes; after enable, turning it off does not orphan existing variants.
4. Verify the existing in-hand Official cards and checkout gates. Do not enable independent-seller checkout or merge changes from the isolated auction proof of concept.

## Black Cat pilot

Jordan 4 Retro Black Cat (2025), FV5029-010. Do not enable a size until SoldKicks owns the pair or can genuinely reserve that size, has its delivered-cost quote and delivery capability, and has a seller-owned or licensed photo. A provider's visible ask is not a reservation; an illustrative image must never suggest actual stock. Never use the in-hand inventory workflow to simulate upstream supply. No outbound sourcing order is placed by this release.

For an in-hand pilot: Admin → Official Drops → Create official listing. Upload your own clean side photo and add a box-label photo; enter price and available pairs by size. Use a delivery estimate supported by actual fulfillment, not a quote from a cached product page. No stock means no purchasable SKU.
