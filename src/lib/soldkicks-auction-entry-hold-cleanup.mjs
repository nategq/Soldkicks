import {pilotSellerAccount,productionConnectPlatform} from './soldkicks-auction-worker-http.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const id=(value,prefix)=>typeof value==='string'&&new RegExp('^'+prefix+'_[A-Za-z0-9]{4,120}$').test(value);
const ref=value=>typeof value==='string'?value:value?.id;
function validRow(row){
  return row?.sellerAccount===pilotSellerAccount&&typeof row.entryExpired==='boolean'&&
    [row.roundId,row.buyerId,row.consentId,row.attemptKey].every(x=>uuid.test(x??''))&&
    id(row.customerId,'cus')&&id(row.paymentMethodId,'pm')&&id(row.intentId,'pi');
}
function observation(row,i){
  if(i?.id!==row.intentId||i.object!=='payment_intent'||i.livemode!==true||i.amount!==1000||i.currency!=='usd'||
    i.capture_method!=='manual'||i.amount_received!==0||ref(i.customer)!==row.customerId||
    !Array.isArray(i.payment_method_types)||i.payment_method_types.join(',')!=='card'||
    i.transfer_data!=null||i.on_behalf_of!=null||i.application_fee_amount!=null||i.transfer_group!=null||
    i.metadata?.soldkicks_auction_round!=null||i.metadata?.soldkicks_auction_claim!=null||
    i.metadata?.sk_auction_verification!=='pilot_live'||i.metadata?.sk_round!==row.roundId||
    i.metadata?.sk_buyer!==row.buyerId||i.metadata?.sk_consent!==row.consentId||i.metadata?.sk_attempt!==row.attemptKey)
    return 'review';
  const c=i.latest_charge;
  const matchingCharge=c?.object==='charge'&&id(c.id,'ch')&&c.livemode===true&&ref(c.payment_intent)===i.id&&
    c.amount===1000&&c.currency==='usd'&&c.captured===false&&c.amount_captured===0&&
    c.payment_method_details?.type==='card'&&ref(c.payment_method)===row.paymentMethodId;
  if(i.status==='canceled'&&i.amount_capturable===0&&
    ((matchingCharge&&(i.payment_method===null||ref(i.payment_method)===row.paymentMethodId))||
      (c===null&&(i.payment_method===null||ref(i.payment_method)===row.paymentMethodId))))return 'canceled';
  if(ref(i.payment_method)!==row.paymentMethodId&&
      !(i.status==='requires_payment_method'&&i.payment_method===null&&matchingCharge&&c.status==='failed'))return 'review';
  if(i.status==='requires_capture'&&i.amount_capturable===1000&&matchingCharge&&c.status==='succeeded')
    return 'cancel';
  if(i.amount_capturable===0&&['requires_confirmation','requires_payment_method','requires_action'].includes(i.status)&&
    (c===null||(matchingCharge&&c.status==='failed')))return row.entryExpired?'cancel':'waiting';
  return 'review';
}

export async function processEntryHoldCleanup({stripe,rpc}){
  const rows=await rpc('soldkicks_auction_list_entry_hold_cleanup',{p_limit:3});
  if(!Array.isArray(rows)||rows.length>3||!rows.every(validRow)||
    new Set(rows.map(row=>row.intentId)).size!==rows.length)return {state:'review'};
  if(!rows.length)return {state:'complete'};
  if((await stripe.accounts.retrieve(null))?.id!==productionConnectPlatform)return {state:'review'};
  const result=await Promise.allSettled(rows.map(async row=>{
    const account={stripeAccount:pilotSellerAccount};
    const read=()=>stripe.paymentIntents.retrieve(row.intentId,{expand:['latest_charge']},account);
    let decision=observation(row,await read());
    if(decision==='cancel'){
      try{
        await stripe.paymentIntents.cancel(row.intentId,{},
          {...account,idempotencyKey:'sk-entry-v1-'+row.attemptKey+'-release'});
      }catch{ /* Cancellation can commit before transport returns; use freshly retrieved proof only. */ }
      decision=observation(row,await read());
    }
    if(decision==='waiting')return true;
    if(decision!=='canceled')return false;
    return await rpc('soldkicks_auction_finish_entry_hold_cleanup',
      {p_attempt:row.attemptKey,p_intent:row.intentId})===true;
  }));
  return {state:result.every(x=>x.status==='fulfilled'&&x.value===true)?'complete':'review'};
}
