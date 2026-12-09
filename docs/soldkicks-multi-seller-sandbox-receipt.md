# Isolated Sandbox receipt verification

The endpoint stays closed by default and checks the existing protected
multi-seller Sandbox scope plus an independent Preview-only
SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_RECEIPTS=rehearsal setting. It cannot
serve Production or the older single-seller rehearsal. The additive SQL
installs only on the already verified isolated schema after independently
checking the exact dedicated database connection and opting in with
soldkicks.multi_seller_receipt_install_scope. It seeds no evidence.

After both hosted buyers have tested the exact round and the Stripe signed
paid event, order and stock disposition have all reached the isolated
ledger, use the winner’s signed-in session to open
/api/live/direct-auction-sandbox/receipt?roomId=<room>&roundId=<round>
on the exact generated protected Preview host. Verify it redirects to the
Stripe test-mode receipt for the same seller and exact winning amount. Do
not print or record the receipt URL, which is private to the buyer.

The losing bidder, seller, unverified user, wrong room, wrong Preview,
refunded/disputed provider data, and failed or unpaid outcomes all receive
the same empty 404. The route retrieves only that original Stripe intent
and latest charge; it never confirms, captures, refunds, or creates an
order. Local fixture provider evidence is not hosted receipt proof.
