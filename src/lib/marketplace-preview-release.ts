import 'server-only';
import {admin} from '@/lib/server';
import {eligibleCarrierRelease,hasVerifiedManualPayoutSchedule,previewCarrierConfig} from './marketplace-preview-carrier';
import {ensurePreviewManualPayoutSchedule} from './marketplace-preview-payout-schedule';
import {marketplacePreviewStripe,releasePreviewTransfers} from './marketplace-preview-transfers';

type Config=NonNullable<ReturnType<typeof previewCarrierConfig>>;
type ReleaseState={
  shipment_status:string;payment_livemode:boolean|null;has_refund_or_dispute:boolean;has_carrier_exception:boolean;
  accepted_at:string|null;delivered_at:string|null;session_id:string|null;payment_intent_id:string|null;amount_cents:number;
};

async function assertReleaseReady(config:Config,orderId:string,chargeId:string){
  const client=admin();
  const state=await client.rpc('marketplace_preview_carrier_release_state',{p_order:orderId,p_provider:config.provider}).maybeSingle();
  const evidence=state.data as ReleaseState|null;
  if(state.error||!evidence||!eligibleCarrierRelease({
    shipmentStatus:evidence.shipment_status,paymentLivemode:evidence.payment_livemode,
    hasRefundOrDispute:evidence.has_refund_or_dispute,hasCarrierException:evidence.has_carrier_exception,
    acceptedAt:evidence.accepted_at,deliveredAt:evidence.delivered_at,
  },config.mode,config.graceMilliseconds,Date.now()))throw new Error('Carrier release is on hold');

  const {stripe,platformAccount}=marketplacePreviewStripe();
  const allocation=await client.from('marketplace_preview_allocations').select('snapshot,platform_account,charge_id')
    .eq('order_id',orderId).maybeSingle();
  if(allocation.error||!allocation.data||allocation.data.charge_id!==chargeId||allocation.data.platform_account!==platformAccount){
    throw new Error('Missing matching sandbox allocation');
  }
  const snapshot=allocation.data.snapshot as {grossCents:number;transfers:{destination?:string}[]};
  if(snapshot.grossCents!==evidence.amount_cents||!Array.isArray(snapshot.transfers)||!snapshot.transfers.length){
    throw new Error('Allocation does not match sandbox order');
  }
  const destinations=[...new Set(snapshot.transfers.map(entry=>entry.destination))];
  for(const destination of destinations){
    if(!destination||destination===platformAccount||!/^acct_[A-Za-z0-9]+$/.test(destination))throw new Error('Invalid transfer destination');
    const settings=await stripe.balanceSettings.retrieve({}, {stripeAccount:destination});
    if(!hasVerifiedManualPayoutSchedule(settings)){
      throw new Error('Manual payout schedule is not verified for a sandbox recipient');
    }
  }

  // Match the payment Stripe records for the exact sandbox order. Read the
  // refund/dispute state last, as close to the transfer write as possible.
  const charge=await stripe.charges.retrieve(chargeId);
  const intent=typeof charge.payment_intent==='string'?charge.payment_intent:charge.payment_intent?.id;
  if(!intent||charge.livemode!==false||charge.paid!==true||charge.captured!==true||charge.status!=='succeeded'||
    charge.disputed!==false||charge.refunded!==false||charge.amount_refunded!==0||
    charge.amount!==evidence.amount_cents||charge.currency!=='usd'||charge.transfer_data||charge.transfer){
    throw new Error('Sandbox source charge is not eligible');
  }
  if(evidence.session_id){
    if(!evidence.session_id.startsWith('cs_test_'))throw new Error('Sandbox session not associated with order');
    const session=await stripe.checkout.sessions.retrieve(evidence.session_id);
    const sessionIntent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
    if(session.livemode!==false||session.payment_status!=='paid'||sessionIntent!==intent)throw new Error('Preview checkout does not match source charge');
  }else if(evidence.payment_intent_id!==intent){
    throw new Error('Preview PaymentIntent does not match source charge');
  }
  const disputes=await stripe.disputes.list({charge:chargeId,limit:1});
  if(disputes.data.length)throw new Error('Disputed sandbox charge');
}

export async function releaseCarrierAttestedPreviewOrders(config:Config){
  // Fail before any DB work unless dedicated sandbox transfer credentials
  // and an explicit Preview configuration pass the executor's checks.
  marketplacePreviewStripe();
  const cutoff=new Date(Date.now()-(config.mode==='delivery-grace'?config.graceMilliseconds:0)).toISOString();
  const {data,error}=await admin().rpc('marketplace_preview_carrier_candidates',{
    p_provider:config.provider,p_mode:config.mode,p_not_after:cutoff,
  });
  if(error)throw new Error('Could not read Sandbox release candidates');
  const ids=(data as {order_id:string}[]).slice(0,10);
  let released=0,held=0;
  for(const {order_id} of ids){
    try{
      const result=await releasePreviewTransfers(order_id,(id,chargeId)=>assertReleaseReady(config,id,chargeId));
      released+=result.transfers.length>0?1:0;
    }catch{held++;}
  }
  return {checked:ids.length,released,held};
}


// Deliberate internal operator step only; neither release nor carrier routes invoke it.
export async function configurePreviewManualPayoutSchedule(destination:string,confirm:string){
  const {stripe,platformAccount,destinations}=marketplacePreviewStripe();
  return ensurePreviewManualPayoutSchedule({env:process.env,stripe,platformAccount,approvedDestinations:destinations,destination,confirm});
}
