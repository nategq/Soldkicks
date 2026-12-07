const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const acct=/^acct_[A-Za-z0-9]{4,100}$/;
const pi=/^pi_[A-Za-z0-9_]{4,120}$/;
const ch=/^ch_[A-Za-z0-9_]{4,120}$/;
const cus=/^cus_[A-Za-z0-9_]{4,120}$/;
const pm=/^pm_[A-Za-z0-9_]{4,120}$/;
const id=x=>typeof x==='string'?x:x?.id;

function stripeReceiptUrl(value){
  if(typeof value!=='string'||value.length>2000)return null;
  try{
    const url=new URL(value);
    if(url.origin!=='https://pay.stripe.com'||url.username||url.password||url.search||url.hash||
      !/^\/receipts\/payment\/[A-Za-z0-9_-]+$/.test(url.pathname))return null;
    return url.href;
  }catch{return null}
}

// The only source of a binding is the private, verified paid-order RPC. Do not
// substitute provider-supplied metadata or a request header for the seller scope.
export async function retrieveSandboxWinnerReceipt({order,viewerId,configuredSeller,binding,retrieve}){
  if(!order||!binding||!uuid.test(order.id??'')||!uuid.test(viewerId??'')||
    !uuid.test(order.seller_id??'')||
    order.buyer_id!==viewerId||order.payment_livemode!==false||order.is_official!==false||
    order.is_dropship!==false||order.stripe_session_id!==null||
    !['paid','awaiting_shipment','shipped','delivered'].includes(order.status)||
    binding.orderId!==order.id||binding.buyerId!==viewerId||binding.sellerId!==order.seller_id||
    !acct.test(configuredSeller??'')||binding.sellerAccountId!==configuredSeller||
    order.stripe_account_id!==configuredSeller||!pi.test(binding.intentId??'')||
    binding.intentId!==order.stripe_payment_intent_id||!Number.isSafeInteger(order.amount_cents)||
    order.amount_cents<50||order.amount_cents>1000000||binding.amountCents!==order.amount_cents||
    binding.feeCents!==order.fee_cents||binding.feeCents!==Math.floor((order.amount_cents*7+50)/100)||
    ![binding.roundId,binding.bidId,binding.claimKey,binding.consentId].every(v=>uuid.test(v??''))||
    !cus.test(binding.customerId??'')||!pm.test(binding.paymentMethodId??''))return null;

  const intent=await retrieve(binding.intentId,{expand:['latest_charge']},{stripeAccount:configuredSeller});
  const metadata={sk_scope:'winner-charge-v1',sk_auction:binding.roundId,sk_bid:binding.bidId,
    sk_claim:binding.claimKey,sk_consent:binding.consentId};
  if(!intent||intent.id!==binding.intentId||intent.livemode!==false||intent.status!=='succeeded'||
    intent.currency!=='usd'||intent.capture_method!=='automatic'||intent.amount!==binding.amountCents||
    intent.amount_received!==binding.amountCents||intent.amount_capturable!==0||
    intent.application_fee_amount!==binding.feeCents||intent.transfer_data!=null||
    intent.on_behalf_of!=null||intent.transfer_group!=null||id(intent.customer)!==binding.customerId||
    id(intent.payment_method)!==binding.paymentMethodId||
    Object.entries(metadata).some(([key,value])=>intent.metadata?.[key]!==value))return null;

  const charge=intent.latest_charge;
  if(!charge||typeof charge!=='object'||charge.object!=='charge'||!ch.test(charge.id??'')||
    id(charge.payment_intent)!==binding.intentId||charge.livemode!==false||charge.currency!=='usd'||
    charge.paid!==true||charge.captured!==true||charge.status!=='succeeded'||
    charge.amount!==binding.amountCents||charge.amount_captured!==binding.amountCents)return null;
  return stripeReceiptUrl(charge.receipt_url);
}
