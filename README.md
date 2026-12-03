# Sold Kicks

A sneakers-only auction and marketplace PWA built with Next.js App Router,
TypeScript, Tailwind CSS, Supabase, Stream Video, and Stripe Connect Express.
Orders and bids are USD only. Checkout and seller onboarding are US only.

## Five-step setup

1. **Install.** Use Node.js 22 LTS or newer. Run `npm ci` and copy
   `.env.example` to `.env.local`. Set `NEXT_PUBLIC_APP_URL` to the exact
   HTTPS origin of the current deployment, or `http://localhost:3000` locally.
2. **Supabase.** Use a fresh test project. Run `supabase/schema.sql` in the SQL
   editor. Copy the project URL, public anon or publishable key, and server-only
   service role key into the corresponding environment variables. Under
   Authentication → URL Configuration, set Site URL and allow
   `<your-origin>/auth/callback`. Keep the default PKCE-compatible signup and
   magic-link email templates and configure SMTP for deployment. Populate the
   `releases` table from verified release dates and source links. Import any
   existing release-calendar data before routing customer traffic to this app.
   On an existing SoldKicks database, apply the photo-count migration in
   `supabase/migrations/` before deploying the updated listing form and API.
3. **Stream.** Configure a Stream Video app and set `STREAM_API_KEY` and
   `STREAM_API_SECRET`. Use the `livestream` call type with backstage.
   Allow viewers (including anonymous viewers) to join live calls. Restrict
   call creation, updates, broadcasting, and ending to the server or the
   appropriate host role. Confirm these roles in your dashboard before testing.
   The server provisions rooms and the seller studio publishes camera and audio.
4. **Stripe.** In test mode, enable Connect Express for US sellers and set
   `STRIPE_SECRET_KEY` and `STRIPE_MODE=test`. Configure two webhook
   destinations at `<your-origin>/api/webhooks/stripe`. The platform
   destination subscribes to `checkout.session.completed`,
   `checkout.session.expired`, `setup_intent.succeeded`,
   `payment_method.attached`, and `payment_method.detached` and supplies
   `STRIPE_WEBHOOK_SECRET`. The connected accounts destination subscribes to
   `account.updated` and supplies `STRIPE_CONNECT_WEBHOOK_SECRET`. Use
   `stripe listen`, including Connect event forwarding, or an HTTPS preview
   to verify both signing secrets and event scopes.
5. **Verify and deploy.** Run `npm run typecheck`, `npm run build`, then
   `npm start`. Import the GitHub branch into Vercel as a Next.js project and
   enter the same environment variables using its dashboard. On Cloudflare,
   use [Workers with OpenNext](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/)
   and validate this Next.js version and the Node.js dependencies in the Worker
   preview first. Cloudflare Pages static export cannot run this app’s
   authenticated server routes and Stripe webhooks. After test-mode validation,
   add soldkicks.com in the deployment dashboard and follow its DNS instructions.
   Update the app origin, Supabase redirect list, and Stripe webhook destinations
   to match the domain when DNS is ready.

## Password recovery

Buyers and sellers use **Forgot password?** on the shared login screen. Supabase
sends the reset email using the project’s configured mail provider. Keep the
**Reset password** template’s default `{{ .ConfirmationURL }}` link for the
existing PKCE callback, and keep `<your-origin>/auth/callback` on the redirect
allowlist. Users must open the link in the browser that requested it.
In a dedicated test inbox, confirm receipt, set a new password, verify the
old password fails and the new one works, then try the original link again.
The user must never be asked for a card, bank details, or Stripe onboarding
to reset their password.

## Test-mode acceptance run

Use separate seller and buyer accounts. Complete test Express onboarding and
confirm the profile shows seller verification. Upload 1–8 sneaker photos and
publish fixed-price, timed, and queued live listings. Save a test card in the
buyer profile. Start a broadcast and open the viewer room on another device.
Check camera/audio, chat, pinning, the three durations, rejection of self-bids,
and simultaneous bids near the close. Submit a bid with less than 10 seconds
remaining and confirm that the deadline moves to 15 seconds from acceptance.
Test a fixed-price checkout and a winner checkout, confirm the 7% rounded fee
and shipping detail, and replay the paid webhook. Also let an open session
expire and confirm another buyer can reserve the listing. Check installation
and offline fallback on both Android and iOS.

## Marketplace and operating rules

- Saving a card enables bidding. The winning bidder pays through Checkout
  after the auction closes. A saved card does not guarantee collection.
- Optional auction Buy Now is available before the first accepted bid. A
  reserved Checkout locks the pair until Stripe confirms payment or expiration.
- Stripe destination charges route proceeds to the seller and collect a 7%
  application fee for Sold Kicks. This implementation does not hold funds in
  escrow. Confirm payout timing, refunds, disputes, tax, and shipping policies
  before enabling live payments.
- Listing photos must be distinct stored objects owned by the seller. Photo-based authenticity review and counterfeit report handling are
  operational steps. A SKU and photo count alone do not establish authenticity.
- The release calendar reads from the database. There is no automated release
  feed or imported legacy calendar in this repository.
- Watch for interrupted checkout creation, missed webhooks, abandoned
  broadcasts, and unpaid winning bids. An operator should reconcile Stripe
  sessions and payments before releasing any stuck reservation. End broadcasts
  through Seller Studio. Keep Stripe in test mode until the acceptance run
  and production operations are verified.
