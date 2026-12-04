# Winner-only live auction payment rollout

This does not change fixed-price purchases, Official Drops, or auction rounds that were opened with the feature off. Ordinary bids are never charged.

## Sandbox validation before enablement

1. Apply `20261204120000_live_winner_autopay.sql` to an isolated SoldKicks database. Deploy this branch with `STRIPE_MODE=test`, only sandbox credentials and webhook secrets, and `LIVE_AUCTION_AUTOPAY_ENABLED=true`. Do not reuse the live site's database or keys for this test.
2. Configure Stripe to deliver `checkout.session.completed`, `payment_intent.succeeded`, `payment_intent.payment_failed`, and `payment_intent.processing` to the existing signed webhook. The settlement worker also reconciles payments if a webhook is delayed. Use the scheduler only after adapting its URL and Vault secret for the chosen sandbox; never run the production URL as the sandbox target.
3. In two sandbox buyer profiles, confirm the charge authorization, enter shipping, and save Stripe test cards. Place competing bids. Confirm no PaymentIntent exists until close and only the highest bid creates a PaymentIntent.
4. Exercise timer expiry (including both viewers disconnecting), early award, ending a room, repeated requests, network interruption, a Stripe test decline, and a card that requires authentication. Pending results must not allow relisting. Verify a failed, unpaid intent is canceled before the seller can restart. Keep manual payment and recovery for rounds that were already open without automatic charging.
5. Verify destination routing and fee, paid order access and shipping privacy, receipt, refunds, and notification replay protection. No real card should be entered or charged.

## Live rollout

Keep the flag off until the sandbox flow passes and the separate live Stripe Connect approval is settled. Apply the additive migration before deploying this revision. Verify Stripe webhook subscriptions, configure the worker with a Vault secret, then enable the feature for new live auction rounds. The seller must not interpret “buyer approval required” or “processing” as paid. Unknown outcomes intentionally remain blocked from relisting and need reconciliation rather than a new charge.

To pause new automatic-pay rounds, stop starting new rounds and let active orders settle before disabling the flag. Rollback must never reuse or delete a funded payment or replace an unresolved PaymentIntent.
