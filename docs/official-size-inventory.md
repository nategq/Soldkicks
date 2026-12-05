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

## Draft #93 isolated paid QA

Apply `supabase/sandbox-migrations/20261205000700_official_variant_checkout_sandbox.sql` **only** to
`uorfkmptxsgwdkezacyc` for this test; leave Production unchanged. It adds a
separate test-mode reservation RPC. `/official-variant-sandbox` is only
available on the two dedicated Sandbox Preview branches and uses the same branch-only keys as
the Official Auction Sandbox. The API checks the Sandbox Stripe account and
its test balance before it can reserve a fixture or create a session.

Provision a confirmed synthetic buyer such as
`qa-buyer@soldkicks-sandbox.invalid` via Supabase Auth admin without
sending an email, and a different synthetic account as Official inventory
owner. Create an in-hand test group with a model name beginning `Sandbox QA `,
at least two sizes with different prices, and adequate stock. Sign in as the
synthetic buyer on Preview. Use the first fixture size ID and quantity 2.
Complete Stripe-hosted Checkout with an official Stripe test card and dummy US
shipping info; use the returned order ID to verify and safely reverify the
payment. Verify the selected size decreased exactly by 2, the other size did
not change, and the order has the right size, unit price and total. Repeat
with the other size and use **Expire unpaid test order** twice to verify
Stripe-confirmed expiration restores stock once. Use no live cards or real
addresses. This test page intentionally sends no email or fulfillment requests
and does not expose its API in Production.

### Preview connection

For Draft #93, use Vercel **Preview Branches → soldkicks-category-preview**,
not Production or all Preview branches. Both of these values must be stored as
sensitive variables:

- `SUPABASE_SERVICE_ROLE_KEY`: only the dedicated SoldKicks Sandbox service secret.
- `OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY`: only the server-side test secret for
  SoldKicks Sandbox Stripe account `acct_1UhOA1LgC2aFSiLC`.

After adding or correcting a value, trigger a fresh branch deployment and look
for both read-only Sandbox connection checks in its build log. A missing or
wrong key must block the build. Never print either key or put it in a
`NEXT_PUBLIC_*` setting. The dedicated QA path does not replace staging
verification of live checkout, production webhooks, or Connect payouts.
