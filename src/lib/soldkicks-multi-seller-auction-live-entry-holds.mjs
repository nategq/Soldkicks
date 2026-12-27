// Legacy entry-hold cleanup only. Bidding is setup-only (verified account,
// saved card via SetupIntent, shipping); no new $10 entry holds are created
// here or anywhere in the multi-seller bid path. This module only releases
// and finishes historical bound holds so none can linger authorized.
const prefix='soldkicks_auction_multi_live_';
const platform='acct_1UhWcfL3kS8Xmdg8';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'_[A-Za-z0-9]{4,120}$').test(x);
const ref=x=>typeof x==='string'?x:x?.id;
const seed=r=>'sk-multi-auction-entry-v1-'+r.attemptKey;
const meta=r=>({sk_auction_verification:'multi_seller_live',sk_round:r.roundId,sk_buyer:r.buyerId,
 sk_consent:r.consentId,sk_attempt:r.attemptKey});
function good(r){
 return [r?.roundId,r?.buyerId,r?.consentId,r?.attemptKey].every(uuid)&&
   id(r.sellerAccount,'acct')&&r.sellerAccount!==platform&&id(r.customerId,'cus')&&id(r.paymentMethodId,'pm')&&
   (r.intentId===null||id(r.intentId,'pi'))&&Number.isFinite(Date.parse(r.confirmUntil))&&typeof r.entryExpired==='boolean';
}
function proof(r,i){
 const metadata=meta(r);
 if(i?.id!==r.intentId||i.object!=='payment_intent'||i.livemode!==true||i.amount!==1000||i.currency!=='usd'||
   i.capture_method!=='manual'||i.amount_received!==0||ref(i.customer)!==r.customerId||
   i.payment_method_types?.join(',')!=='card'||i.transfer_data!=null||i.on_behalf_of!=null||
   i.application_fee_amount!=null||i.transfer_group!=null||i.metadata?.soldkicks_auction_claim!=null||
   i.metadata?.soldkicks_auction_round!=null||Object.keys(metadata).some(k=>i.metadata?.[k]!==metadata[k]))
   return 'review';
 const c=i.latest_charge;
 const match=c?.object==='charge'&&id(c.id,'ch')&&c.livemode===true&&c.currency==='usd'&&ref(c.payment_intent)===i.id&&
   c.amount===1000&&c.captured===false&&c.amount_captured===0&&ref(c.payment_method)===r.paymentMethodId&&
   c.payment_method_details?.type==='card';
 if(i.status==='requires_confirmation'&&ref(i.payment_method)===r.paymentMethodId&&i.amount_capturable===0&&c===null)
   return 'unconfirmed';
 if(i.status==='requires_capture'&&match&&c.status==='succeeded'&&ref(i.payment_method)===r.paymentMethodId&&i.amount_capturable===1000)
   return 'held';
 if(i.status==='canceled'&&i.amount_capturable===0&&(i.payment_method==null||ref(i.payment_method)===r.paymentMethodId)){
   if(match&&c.status==='succeeded')return 'released';
   if(c===null||match&&c.status==='failed')return 'closed_without_hold';
 }
 if(['requires_payment_method','requires_action'].includes(i.status)&&i.amount_capturable===0&&
   (i.payment_method==null||ref(i.payment_method)===r.paymentMethodId)&&(c===null||match&&c.status==='failed'))
   return 'unconfirmed';
 return 'review';
}
function recover(stripe,r){
 const a={stripeAccount:r.sellerAccount};
 return {async read(){return proof(r,await stripe.paymentIntents.retrieve(r.intentId,{expand:['latest_charge']},a));},
   async release(){try{await stripe.paymentIntents.cancel(r.intentId,{}, {...a,idempotencyKey:seed(r)+'-release'});}catch{/* Stripe readback decides. */}
     return this.read();}};
}
const finished=s=>s==='released'||s==='closed_without_hold';
const attestPlatform=async stripe=>(await stripe.accounts.retrieve(null))?.id===platform;

export async function processMultiSellerEntryHoldCleanup({stripe,rpc}){
 try{
   const rows=await rpc(prefix+'list_entry_hold_cleanup',{p_limit:3});
   if(!Array.isArray(rows)||rows.length>3||!rows.every(r=>good(r)&&r.entryExpired===true&&r.intentId!==null)||
     new Set(rows.map(r=>r.intentId)).size!==rows.length)return {state:'review'};
   if(!rows.length)return {state:'complete'};
   if(!await attestPlatform(stripe))return {state:'review'};
   const result=await Promise.allSettled(rows.map(async r=>{
     const port=recover(stripe,r);
     let state=await port.read();
     if(state==='held'||state==='unconfirmed')state=await port.release();
     return finished(state)&&await rpc(prefix+'finish_entry_hold_cleanup',{p_attempt:r.attemptKey,p_intent:r.intentId})===true;
   }));
   return {state:result.every(x=>x.status==='fulfilled'&&x.value===true)?'complete':'review'};
 }catch{return {state:'review'};}
}
