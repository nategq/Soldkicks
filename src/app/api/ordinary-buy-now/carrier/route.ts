import {createHash,timingSafeEqual} from 'node:crypto';
import {admin,RequestError} from '@/lib/server';
import {ordinaryConfig,ordinaryRuntime} from '@/lib/ordinary-buy-now-runtime';
import {planOrdinaryTransfer,signedOrdinaryPickup} from '@/lib/ordinary-buy-now-payments';
import {readLimitedCarrierBody} from '@/lib/marketplace-preview-carrier';

const idOf=(value:string|{id:string}|null)=>typeof value==='string'?value:value?.id;

export async function POST(request:Request) {
  try{
    const config=ordinaryConfig();
    const key=process.env.ORDINARY_BUY_NOW_17TRACK_KEY;
    const sign=request.headers.get('sign');
    if(!key||!sign||!/^\p{ASCII_Hex_Digit}{64}$/u.test(sign))return new Response(null,{status:400});
    const bytes=await readLimitedCarrierBody(request,256*1024);
    if(!bytes)return new Response(null,{status:400});
    const expected=createHash('sha256').update(bytes).update('/').update(key).digest();
    if(!timingSafeEqual(expected,Buffer.from(sign,'hex')))return new Response(null,{status:400});
    const msg=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes));
    const tag=msg?.data?.tag;
    if(typeof tag!=='string'||!/^skord_[a-z0-9]{32,64}$/.test(tag))return new Response(null,{status:200});
    const client=admin();
    const {data:o,error}=await client.from('ordinary_buy_now_orders')
      .select('id,state,paid_at,registered_at,tracking_number,carrier_code,tracking_tag,hold_reason,transfer_id,charge_id,intent_id,total_cents,seller_id,destination,livemode')
      .eq('tracking_tag',tag).eq('livemode',config.livemode).maybeSingle();
    if(error)return new Response(null,{status:503});
    if(!o||o.state!=='paid'||o.hold_reason||o.transfer_id||!o.charge_id||!o.intent_id||!o.paid_at||
      !o.registered_at||!o.tracking_number||!o.carrier_code)return new Response(null,{status:200});
    // Shipments must already have been assigned by the trusted registrar, not
    // by buyer or seller input to this webhook.
    const shipment={token:o.tracking_tag,trackingNumber:o.tracking_number,carrierCode:o.carrier_code,
      paidAt:Date.parse(o.paid_at),registeredAt:Date.parse(o.registered_at)};
    const eventTime=Date.parse(msg?.data?.track_info?.latest_event?.time_utc);
    if(msg.event==='TRACKING_UPDATED'&&msg.data.number===shipment.trackingNumber&&msg.data.carrier===shipment.carrierCode&&
      ['DeliveryFailure','Exception','Expired'].includes(msg.data.track_info?.latest_status?.status)&&
      Number.isFinite(eventTime)&&eventTime>=shipment.registeredAt&&eventTime<=Date.now()){
      const held=await client.from('ordinary_buy_now_orders').update({hold_reason:'carrier-exception'})
        .eq('id',o.id).eq('tracking_tag',shipment.token).is('hold_reason',null);
      return new Response(null,{status:held.error?503:200});
    }
    const pickup=signedOrdinaryPickup(bytes,sign,key,shipment);
    if(!pickup)return new Response(null,{status:200});
    const {stripe,platformId}=await ordinaryRuntime();
    const order={id:o.id,sellerId:o.seller_id,destination:o.destination,totalCents:o.total_cents,
      merchandiseCents:o.total_cents,livemode:o.livemode};
    const plan=await planOrdinaryTransfer({order,shipment,pickup,chargeId:o.charge_id,intentId:o.intent_id,platformId,stripe});
    const pick=await client.from('ordinary_buy_now_orders').update({pickup_at:new Date(pickup.occurredAt).toISOString()})
      .eq('id',o.id).eq('tracking_tag',shipment.token).eq('state','paid').is('pickup_at',null).is('hold_reason',null);
    if(pick.error)return new Response(null,{status:503});
    // Claim once, before the provider write. A timeout or unknown response
    // never triggers a second automatic transfer; reconcile the stable key.
    const claimed=await client.rpc('claim_ordinary_buy_now_transfer',{p_order:o.id}).maybeSingle();
    const locked=claimed.data as {id:string;charge_id:string;destination:string;tracking_tag:string}|null;
    if(claimed.error)return new Response(null,{status:503});
    if(!locked||locked.id!==o.id||locked.charge_id!==o.charge_id||
      locked.destination!==o.destination||locked.tracking_tag!==shipment.token)return new Response(null,{status:200});
    // Check Stripe again immediately before executing, after claiming.
    await planOrdinaryTransfer({order,shipment,pickup,chargeId:o.charge_id,intentId:o.intent_id,platformId,stripe});
    const check=await client.from('ordinary_buy_now_orders').select('id')
      .eq('id',o.id).eq('state','paid').eq('tracking_tag',shipment.token).is('hold_reason',null).maybeSingle();
    if(check.error||!check.data)return new Response(null,{status:503});
    const transfer=await stripe.transfers.create(plan.params,{idempotencyKey:plan.idempotencyKey});
    if(!/^tr_[A-Za-z0-9]+$/.test(transfer.id)||transfer.livemode!==config.livemode||transfer.amount!==plan.params.amount||
       transfer.currency!=='usd'||idOf(transfer.destination)!==o.destination||idOf(transfer.source_transaction)!==o.charge_id||
       transfer.transfer_group!==plan.params.transfer_group)return new Response(null,{status:503});
    const saved=await client.from('ordinary_buy_now_orders').update({transfer_id:transfer.id,state:'transferred'})
      .eq('id',o.id).eq('state','paid').is('transfer_id',null).select('id').maybeSingle();
    return new Response(null,{status:saved.error||!saved.data?503:200});
  }catch(error){return new Response(null,{status:error instanceof RequestError?error.status:503});}
}
