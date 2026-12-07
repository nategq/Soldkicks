import {directSandboxEnabled,sellerDirectApplicationFee} from './seller-direct-sandbox.mjs';

const scope='soldkicks_direct_auction_sandbox_v1';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const intentId=/^pi_[A-Za-z0-9_]{4,120}$/;
const methodId=/^pm_[A-Za-z0-9_]{4,120}$/;
const marker = bid => ({sk_scope:scope,sk_auction:bid.auctionId,sk_bid:bid.id});
function identifiers(bid,env) {
  if (!directSandboxEnabled(env) || env.SOLDKICKS_DIRECT_AUCTION_SANDBOX !== 'enabled' ||
      bid?.isOfficial!==false || bid.livemode!==false || bid.currency!=='usd' ||
      bid.sellerAccountId!==env.SOLDKICKS_CONNECT_SANDBOX_SELLER ||
      ![bid.auctionId,bid.id,bid.bidderId].every(value=>uuid.test(value??''))) {
    throw new Error('Bid is outside the isolated independent auction Sandbox');
  }
  return sellerDirectApplicationFee(bid.amountCents);
}

function eligibleSeller(bid,account) {
  if (account?.id!==bid.sellerAccountId || account.country!=='US' ||
      account.charges_enabled!==true || account.payouts_enabled!==true ||
      account.capabilities?.card_payments!=='active' ||
      account.controller?.fees?.payer!=='account' ||
      account.controller?.losses?.payments!=='stripe' ||
      account.controller?.requirement_collection!=='stripe' ||
      account.controller?.stripe_dashboard?.type!=='full') {
    throw new Error('The connected seller is ineligible for direct auction payments');
  }
}

// Inputs must come from authenticated, server-owned fixtures. Obtain paymentMethod
// by retrieving it under this connected account; never reuse a platform method.
export function planAuctionBidAuthorization({bid,account,paymentMethod,env}) {
  const fee=identifiers(bid,env);
  eligibleSeller(bid,account);
  if (!paymentMethod || !methodId.test(paymentMethod.id??'') ||
      paymentMethod.type!=='card' || paymentMethod.livemode!==false ||
      paymentMethod.id!==bid.paymentMethodId ||
      paymentMethod.customer!==bid.stripeCustomerId ||
      !/^cus_[A-Za-z0-9_]{4,120}$/.test(bid.stripeCustomerId??'')) {
    throw new Error('The bidder requires a matching seller-scoped test card');
  }
  return {
    params:{amount:bid.amountCents,currency:'usd',customer:bid.stripeCustomerId,
      payment_method:paymentMethod.id,automatic_payment_methods:{enabled:true,allow_redirects:'never'},
      capture_method:'manual',application_fee_amount:fee,metadata:marker(bid)},
    options:{stripeAccount:bid.sellerAccountId,idempotencyKey:'sk-auction-authorize-'+bid.id},
  };
}

function matchedIntent(bid,intent,fee) {
  const tags=marker(bid);
  return intent && intentId.test(bid.intentId??'') && intent.id===bid.intentId &&
    intent.livemode===false && intent.currency==='usd' && intent.amount===bid.amountCents &&
    intent.capture_method==='manual' && intent.application_fee_amount===fee &&
    intent.customer===bid.stripeCustomerId && intent.payment_method===bid.paymentMethodId &&
    intent.transfer_data==null && intent.on_behalf_of==null && intent.transfer_group==null &&
    Object.entries(tags).every(([k,v])=>intent.metadata?.[k]===v);
}

// Cancels only an exact seller-scoped nonwinner with no captured money.
export function isMatchedUncapturedAuctionIntent({bid,intent,env}) {
  let fee;
  try { fee=identifiers(bid,env); } catch { return false; }
  if (!intent || !['requires_payment_method','requires_confirmation','requires_action','requires_capture','canceled'].includes(intent.status) ||
      intent.amount_received!==0) return false;
  // Stripe can clear a failed/canceled intent's method; the bound intent ID,
  // seller, customer, amount, fee and metadata still have to match exactly.
  const forgotMethod=intent.payment_method==null&&['requires_payment_method','canceled'].includes(intent.status);
  return matchedIntent(bid,forgotMethod?{...intent,payment_method:bid.paymentMethodId}:intent,fee);
}

// Lock the auction and persist its selected bid before calling; retrieve the
// intent under stripeAccount. Treat uncertain capture as reconciliation, not decline.
export function planAuctionWinnerCapture({bid,account,intent,lockedWinnerBidId,env}) {
  const fee=identifiers(bid,env);
  eligibleSeller(bid,account);
  if (lockedWinnerBidId!==bid.id || !matchedIntent(bid,intent,fee) ||
      intent.status!=='requires_capture' || intent.amount_capturable!==bid.amountCents ||
      intent.amount_received!==0) throw new Error('Winning bid is not matched and fully authorized');
  return {intentId:intent.id,params:{amount_to_capture:bid.amountCents,application_fee_amount:fee},
    options:{stripeAccount:bid.sellerAccountId,idempotencyKey:'sk-auction-capture-'+bid.id}};
}

// Caller must verify the Stripe signature first and re-fetch the PaymentIntent
// under the connected account. Persist a compare-and-set and notify only once.
export function reconcileAuctionCapture({bid,event,intent,lockedWinnerBidId,env}) {
  const fee=identifiers(bid,env);
  if (lockedWinnerBidId!==bid.id || !matchedIntent(bid,intent,fee) ||
      event?.account!==bid.sellerAccountId || event.livemode!==false ||
      event.data?.object?.id!==bid.intentId) return {status:'reconcile',award:false};
  if (event.type==='payment_intent.succeeded' && intent.status==='succeeded' &&
      intent.amount_received===bid.amountCents && intent.amount_capturable===0) {
    return {status:'paid',award:true};
  }
  if (event.type==='payment_intent.canceled' && intent.status==='canceled' &&
      intent.amount_received===0) {
    return {status:'failed',award:false,sellerAction:'offer_restart_or_relist'};
  }
  // A confirmation decline can still be retried; no fallback can start until
  // the selected intent is verifiably canceled to avoid two paid winners.
  return {status:'reconcile',award:false};
}
