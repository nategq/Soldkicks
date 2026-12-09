import {readMultiSellerAuctionSandboxScope} from './soldkicks-multi-seller-auction-sandbox-transport.mjs';

const route='/api/live/direct-auction-sandbox/receipt';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const stripeId=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'_[A-Za-z0-9]{4,120}$').test(x);
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const denied=()=>new Response(null,{status:404,headers});
const ref=x=>typeof x==='string'?x:x?.id;

function verifiedReceiptTarget(i,e){
  const ch=i?.latest_charge;
  if(i?.object!=='payment_intent'||i.id!==e.intentId||i.livemode!==false||i.status!=='succeeded'||
   i.currency!=='usd'||i.amount!==e.grossCents||i.amount_received!==e.grossCents||i.amount_capturable!==0||
   i.application_fee_amount!==e.feeCents||i.capture_method!=='automatic'||
   i.transfer_data!=null||i.on_behalf_of!=null||i.transfer_group!=null||
   i.metadata?.soldkicks_auction_round!==e.roundId||i.metadata?.soldkicks_auction_claim!==e.claimKey||
   ref(i.customer)!==e.customerId||ref(i.payment_method)!==e.paymentMethodId||
   ch?.object!=='charge'||!stripeId(ch.id,'ch')||ref(ch.payment_intent)!==i.id||
   ch.livemode!==false||ch.status!=='succeeded'||ch.paid!==true||ch.captured!==true||
   ch.currency!=='usd'||ch.amount_captured!==e.grossCents||ch.disputed!==false||ch.refunded!==false||ch.amount_refunded!==0||
   ch.transfer!=null||ch.transfer_data!=null||ch.on_behalf_of!=null||ch.transfer_group!=null||
   ref(ch.customer)!==e.customerId||ref(ch.payment_method)!==e.paymentMethodId||ch.payment_method_details?.type!=='card'||
   typeof ch.receipt_url!=='string'||ch.receipt_url.length>2048)return null;
  const u=new URL(ch.receipt_url);
  return u.origin==='https://pay.stripe.com'&&!u.username&&!u.password&&!u.hash&&
    /^\/receipts\/payment\/[A-Za-z0-9_.%-]+$/.test(u.pathname)?u.href:null;
}

export async function readMultiSellerSandboxReceipt(request,{env,viewer,rpc,makeStripe}){
  const scope=readMultiSellerAuctionSandboxScope(env),url=new URL(request.url);
  if(env?.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_RECEIPTS!=='rehearsal'||!scope||
    request.method!=='GET'||url.origin!==scope.origin||url.pathname!==route||
    [...url.searchParams.keys()].sort().join(',')!=='roomId,roundId')return denied();
  const room=url.searchParams.get('roomId'),round=url.searchParams.get('roundId');
  if(!uuid(room)||!uuid(round))return denied();
  try{
    const actor=await viewer();
    if(!uuid(actor?.id)||actor.is_anonymous!==false||!actor.email_confirmed_at)return denied();
    const e=await rpc('soldkicks_auction_multi_test_winner_receipt',{
     p_platform:scope.platform,p_origin:scope.origin,p_room:room,p_round:round,p_buyer:actor.id,
    });
    if(e?.roomId!==room||e.roundId!==round||e.buyerId!==actor.id||e.sellerId===actor.id||
     !uuid(e.sellerId)||!uuid(e.orderId)||!uuid(e.claimKey)||!stripeId(e.sellerAccount,'acct')||
     [scope.platform,'acct_1UhWcfL3kS8Xmdg8','acct_1Uk6uMQ6vSdwFPCm','acct_1UhZiHLXC9a8QD9m'].includes(e.sellerAccount)||
     !stripeId(e.intentId,'pi')||!stripeId(e.customerId,'cus')||!stripeId(e.paymentMethodId,'pm')||
     !Number.isInteger(e.grossCents)||e.grossCents<500||e.grossCents>1000000||
     e.feeCents!==Math.floor((7*e.grossCents+50)/100))return denied();
    const stripe=makeStripe(scope.key),platform=await stripe.accounts.retrieve(null);
    if(platform?.id!==scope.platform||(platform.livemode!==undefined&&platform.livemode!==false))return denied();
    const intent=await stripe.paymentIntents.retrieve(e.intentId,{expand:['latest_charge']},{stripeAccount:e.sellerAccount});
    const target=verifiedReceiptTarget(intent,e);
    return target?new Response(null,{status:303,headers:{...headers,Location:target}}):denied();
  }catch{return denied();}
}
