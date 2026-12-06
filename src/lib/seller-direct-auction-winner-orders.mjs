const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const id=x=>typeof x==='string'?x:x?.id;
const only=(obj,keys)=>obj!==null&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).every(key=>keys.includes(key));
const text=(value,max)=>typeof value==='string'&&value.trim().length>0&&value.trim().length<=max&&
  !/[\x00-\x1f\x7f]/.test(value)?value.trim():null;

export function parseWinnerAuctionShipping(value){
  if(!only(value,['name','address'])||!only(value.address,['line1','line2','city','state','postal_code','country']))return null;
  const a=value.address;
  const name=text(value.name,120),line1=text(a.line1,150),city=text(a.city,100),state=text(a.state,2)?.toUpperCase();
  const line2=a.line2===undefined||a.line2===''?'':text(a.line2,100);
  const postal_code=text(a.postal_code,10);
  if(!name||!line1||!city||!state||!/^[A-Z]{2}$/.test(state)||line2===null||
      !/^\d{5}(-\d{4})?$/.test(postal_code??'')||a.country!=='US')return null;
  return {name,address:{line1,...(line2?{line2}:{}),city,state,postal_code,country:'US'}};
}

// Caller must have verified the signature on the raw body and retrieved the
// PaymentIntent with Stripe-Account for the same test seller. No customer data
// or destination address is taken from event input.
export async function finalizeSandboxAuctionOrder({env,orderRpc,claim,event,intent}){
  if(env?.VERCEL_ENV!=='preview'||env?.VERCEL_GIT_COMMIT_REF!=='soldkicks-auction-winner-charge'||
      env?.SOLDKICKS_SINGLE_WINNER_SANDBOX!=='enabled'||env?.STRIPE_MODE!=='test'||
      env?.NEXT_PUBLIC_SUPABASE_URL!=='https://uorfkmptxsgwdkezacyc.supabase.co'||
      !/^acct_[A-Za-z0-9]{4,100}$/.test(env.SOLDKICKS_CONNECT_SANDBOX_SELLER??''))return null;
  if(!claim||!event||!intent||!Number.isSafeInteger(claim.amountCents)||claim.amountCents<50||claim.amountCents>1000000||
      ![claim.roundId,claim.bidId,claim.claimKey,claim.consentId].every(x=>uuid.test(x??''))||
      !/^pi_[A-Za-z0-9_]{4,120}$/.test(claim.intentId??'')||!/^evt_[A-Za-z0-9_]{4,120}$/.test(event.id??'')||
      claim.sellerAccountId!==env.SOLDKICKS_CONNECT_SANDBOX_SELLER||event.account!==claim.sellerAccountId||
      event.type!=='payment_intent.succeeded'||event.livemode!==false||event.data?.object?.id!==claim.intentId||
      intent.livemode!==false||intent.status!=='succeeded'||intent.id!==claim.intentId||intent.currency!=='usd'||
      intent.capture_method!=='automatic'||intent.amount!==claim.amountCents||intent.amount_received!==claim.amountCents||
      intent.amount_capturable!==0||id(intent.customer)!==claim.customerId||id(intent.payment_method)!==claim.paymentMethodId||
      intent.transfer_data!=null||intent.on_behalf_of!=null||intent.transfer_group!=null)return null;
  const metadata={sk_scope:'winner-charge-v1',sk_auction:claim.roundId,sk_bid:claim.bidId,sk_claim:claim.claimKey,sk_consent:claim.consentId};
  if(Object.entries(metadata).some(([k,v])=>intent.metadata?.[k]!==v))return null;
  const feeCents=Math.floor((claim.amountCents*7+50)/100);
  if(intent.application_fee_amount!==feeCents)return null;
  return await orderRpc('paid',{
    roundId:claim.roundId,bidId:claim.bidId,claimKey:claim.claimKey,intentId:claim.intentId,
    sellerAccountId:claim.sellerAccountId,amountCents:claim.amountCents,feeCents,eventId:event.id,
  });
}
