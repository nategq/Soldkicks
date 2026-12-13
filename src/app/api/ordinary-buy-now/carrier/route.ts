import {createHash,timingSafeEqual} from 'node:crypto';
import {admin,RequestError} from '@/lib/server';
import {assertOrdinaryWebhookVerificationIsPreLaunch,ordinaryCarrierSettings} from '@/lib/ordinary-buy-now-runtime';
import {ordinarySignedDeliveryEvidence} from '@/lib/ordinary-buy-now-delivery-evidence';
import {signedOrdinaryPickup} from '@/lib/ordinary-buy-now-payments';
import {readLimitedCarrierBody} from '@/lib/marketplace-preview-carrier';

export async function POST(request:Request) {
  try{
    const config=ordinaryCarrierSettings();
    if(new URL(request.url).origin!==config.origin)return new Response(null,{status:404});
    const key=process.env.ORDINARY_BUY_NOW_17TRACK_KEY;
    const sign=request.headers.get('sign');
    if(!key||!sign||!/^\p{ASCII_Hex_Digit}{64}$/u.test(sign))return new Response(null,{status:400});
    const bytes=await readLimitedCarrierBody(request,256*1024);
    if(!bytes)return new Response(null,{status:400});
    const expected=createHash('sha256').update(bytes).update('/').update(key).digest();
    if(!timingSafeEqual(expected,Buffer.from(sign,'hex')))return new Response(null,{status:400});
    const msg=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes));
    if(config.verifyOnly){
      if(msg?.event!=='TRACKING_UPDATED'||!msg.data||typeof msg.data!=='object'||Array.isArray(msg.data))
        return new Response(null,{status:204});
      await assertOrdinaryWebhookVerificationIsPreLaunch();
      // Provider Test Webhook evidence only. Never write to orders in this role.
      return Response.json({status:'signed-delivery-verified'});
    }
    const tag=msg?.data?.tag;
    if(typeof tag!=='string'||!/^skord_[a-z0-9]{32,64}$/.test(tag))return new Response(null,{status:200});
    const client=admin();
    const {data:o,error}=await client.from('ordinary_buy_now_orders')
      .select('id,state,paid_at,registered_at,tracking_number,carrier_code,tracking_tag,charge_id,intent_id,pickup_at,hold_reason')
      .eq('tracking_tag',tag).eq('livemode',config.livemode).maybeSingle();
    if(error)return new Response(null,{status:503});
    if(!o||o.state!=='paid'||!o.charge_id||!o.intent_id||!o.paid_at||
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
    if(config.livemode&&o.hold_reason===null&&o.pickup_at){
      const delivery=ordinarySignedDeliveryEvidence(bytes,sign,key,{
        tag:shipment.token,trackingNumber:shipment.trackingNumber,carrierCode:shipment.carrierCode,
        registeredAt:shipment.registeredAt,pickupAt:Date.parse(o.pickup_at),
      });
      if(delivery){
        const result=await client.rpc('ordinary_buy_now_live_beta_delivery',{
          p_order:o.id,p_charge:o.charge_id,p_tag:shipment.token,p_carrier:shipment.carrierCode,
          p_delivery:new Date(delivery.deliveredAt).toISOString(),p_reference:delivery.reference,
        });
        return new Response(null,{status:result.error?503:200});
      }
    }
    const pickup=signedOrdinaryPickup(bytes,sign,key,shipment);
    if(!pickup)return new Response(null,{status:200});
    // Carrier verification records fulfillment only. Stripe pays the seller directly.
    const pick=await client.from('ordinary_buy_now_orders').update({pickup_at:new Date(pickup.occurredAt).toISOString()})
      .eq('id',o.id).eq('tracking_tag',shipment.token).eq('state','paid').is('pickup_at',null);
    return new Response(null,{status:pick.error?503:200});
  }catch(error){return new Response(null,{status:error instanceof RequestError?error.status:503});}
}
