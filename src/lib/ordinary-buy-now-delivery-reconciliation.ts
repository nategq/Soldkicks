import {ordinaryBuyNowCapRehearsal} from './ordinary-buy-now-cap-rehearsal';
import {ordinarySignedDeliveryEvidence} from './ordinary-buy-now-delivery-evidence';

type ShipmentOrder=Readonly<{
  id:string;livemode:boolean;state:string;holdReason:string|null;chargeId:string;tag:string;
  trackingNumber:string;carrierCode:number;registeredAt:number;pickupAt:number|null;
}>;
type RecordDelivery=Readonly<{
  orderId:string;chargeId:string;tag:string;carrierCode:number;deliveredAt:string;reference:string;
}>;

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const charge=/^ch_[A-Za-z0-9]+$/;

// The future private webhook adapter must load the shipment from the database,
// not from client input, and pass its dedicated reconciliation writer here.
// This function is not a route and doesn't grant any role access. Even valid
// evidence must pass the locked DB check again before affecting capacity.
export async function reconcileOrdinarySandboxDelivery(
  env:NodeJS.ProcessEnv,
  input:{raw:Uint8Array;signature:string|null;key:string;order:ShipmentOrder},
  recordVerifiedDelivery:(proof:RecordDelivery)=>Promise<boolean>,
  now=Date.now(),
){
  const {order}=input;
  if(!ordinaryBuyNowCapRehearsal(env)||order.livemode!==false||order.state!=='paid'||
    order.holdReason!==null||!uuid.test(order.id)||!charge.test(order.chargeId))
    return 'not_applicable' as const;
  const proof=ordinarySignedDeliveryEvidence(input.raw,input.signature,input.key,order,now);
  if(!proof)return 'unverified' as const;
  const accepted=await recordVerifiedDelivery({
    orderId:order.id,chargeId:order.chargeId,tag:order.tag,carrierCode:order.carrierCode,
    deliveredAt:new Date(proof.deliveredAt).toISOString(),reference:proof.reference,
  });
  return accepted===true?'recorded':'review_required';
}
