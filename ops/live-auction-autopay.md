# Funded live auction rollout

Fixed-price purchases, Official Drops, and existing auction rounds are unchanged. A funded bid uses a temporary Stripe authorisation for the exact displayed amount, not a purchase. Only the highest accepted bid at the server's deadline can be captured. The app requests cancellation of unused holds; the issuer controls when available funds return. A bid is not accepted if the issuer declines, requires verification, if another bidder changed the quote, or if approval misses the deadline.

## Sandbox validation before enablement

1. Apply `20261204120000_live_winner_autopay.sql` to an isolated SoldKicks database. Deploy this branch with `STRIPE_MODE=test`, only sandbox credentials and webhook secrets, and `LIVE_AUCTION_AUTOPAY_ENABLED=true`. Do not reuse production Supabase or live credentials.
2. Configure Stripe to deliver `checkout.session.completed`, `payment_intent.succeeded`, `payment_intent.payment_failed`, and `payment_intent.processing` to the existing signed webhook. Configure the scheduled worker for the sandbox URL and Vault secret; it retries unused-hold cancellation and winner capture even if all browsers close.
3. Use two verified test buyers, a test Connect seller, and Stripe's successful, insufficient-funds, and authentication-required card fixtures. Check that declines never insert a bid, stale quotes don't bid at a higher amount, and Stripe confirms no funds are captured during bidding.
4. Try simultaneous bids at one price and bids before and after the timer expires. Only one bid accepts a given amount; the server clock decides the deadline. A pending issuer response at zero isn't accepted. Verify the losing holds are canceled and the winner's original intent is captured once, including duplicate requests and interrupted responses.
5. Verify 7% commission, seller payout destination, receipts, shipping privacy, refunds, and webhook replay protections. No real card should be entered or charged. For a failed capture, verify the item remains unsold and the seller can restart only after Stripe confirms the failed attempt cannot be charged. An uncertain capture must remain pending, not be relisted.

## Live rollout

Keep the flag off until the sandbox flow passes, live Stripe Connect supports SoldKicks' marketplace routing, and the restricted key supports reading, creating, confirming, capturing and canceling intents. Apply the additive migration before deploying this revision. Verify signed webhook subscriptions and that the worker reaches the intended environment before enabling funded rounds. To pause, stop opening new funded rounds and reconcile all active intents and orders before disabling the worker or switching Stripe mode. Never replace an unresolved intent with a new charge.
