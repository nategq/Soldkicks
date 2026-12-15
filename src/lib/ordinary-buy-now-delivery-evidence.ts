import {createHash,timingSafeEqual} from 'node:crypto';

type BoundShipment=Readonly<{tag:string;trackingNumber:string;carrierCode:number;registeredAt:number;pickupAt:number|null}>;
const verifiedDelivery:unique symbol=Symbol('ordinary signed delivery');
const record=(v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;

function evidenceTime(event:unknown,stage:string,subStatus:string){
  const row=record(event);
  if(row?.stage!==stage||row.sub_status!==subStatus||typeof row.time_utc!=='string'||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(row.time_utc))return null;
  const time=Date.parse(row.time_utc);
  return Number.isSafeInteger(time)&&new Date(time).toISOString().slice(0,19)===row.time_utc.slice(0,19)?time:null;
}

const deliveryTime=(event:unknown)=>evidenceTime(event,'Delivered','Delivered_Other');
const pickupTime=(event:unknown)=>evidenceTime(event,'InTransit','InTransit_PickedUp');
type MissingPickupShipment=Omit<BoundShipment,'pickupAt'>&Readonly<{paidAt:number}>;

// Provider-disconnected release evidence for a previously verified, bound
// shipment. This never mutates a shipment, order, payment, or payout.
function signedDeliverySnapshot(raw:Uint8Array,signature:string|null,key:string,shipment:Omit<BoundShipment,'pickupAt'>,now:number){
  if(!raw.length||raw.length>256*1024||!key||key.length>512||/\s/.test(key)||!signature||
    !/^[a-f\d]{64}$/i.test(signature)||!/^skord_[a-z0-9]{32,64}$/.test(shipment.tag)||
    !/^[a-z\d]{4,80}$/i.test(shipment.trackingNumber)||!Number.isSafeInteger(shipment.carrierCode)||shipment.carrierCode<=0||
    ![now,shipment.registeredAt].every(Number.isSafeInteger)||shipment.registeredAt<=0||shipment.registeredAt>=now)return null;
  const digest=createHash('sha256').update(raw).update('/').update(key).digest();
  if(!timingSafeEqual(digest,Buffer.from(signature,'hex')))return null;
  try{
    const msg=record(JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(raw)));
    const data=record(msg?.data),info=record(data?.track_info),latest=record(info?.latest_status);
    const providers=record(info?.tracking)?.providers;
    if(msg?.event!=='TRACKING_UPDATED'||data?.tag!==shipment.tag||data?.number!==shipment.trackingNumber||
      data?.carrier!==shipment.carrierCode||latest?.status!=='Delivered'||latest?.sub_status!=='Delivered_Other'||
      !Array.isArray(providers))return null;
    const deliveredAt=deliveryTime(info?.latest_event);
    if(deliveredAt===null||deliveredAt<=shipment.registeredAt||deliveredAt>now||now-deliveredAt>7*86400_000)return null;
    const matched=providers.map(record).filter(p=>record(p?.provider)?.key===shipment.carrierCode);
    if(matched.length!==1||!Array.isArray(matched[0]?.events)||!matched[0].events.some(e=>deliveryTime(e)===deliveredAt))return null;
    return {deliveredAt,events:matched[0].events as unknown[]};
  }catch{return null;}
}

export function ordinarySignedDeliveryEvidence(raw:Uint8Array,signature:string|null,key:string,shipment:BoundShipment,now=Date.now()){
  const pickupAt=shipment.pickupAt;
  if(pickupAt===null||!Number.isSafeInteger(pickupAt)||pickupAt<shipment.registeredAt||pickupAt>=now)return null;
  const snapshot=signedDeliverySnapshot(raw,signature,key,shipment,now);
  if(!snapshot||snapshot.deliveredAt<=pickupAt)return null;
  return { [verifiedDelivery]:true,deliveredAt:snapshot.deliveredAt,reference:createHash('sha256')
    .update(JSON.stringify([shipment.tag,shipment.carrierCode,shipment.registeredAt,pickupAt,snapshot.deliveredAt])).digest('hex') };
}

// A first Delivered callback can carry the missing pickup scan. Require both
// events in the uniquely matched registered carrier's signed history.
export function ordinarySignedHistoricalPickup(raw:Uint8Array,signature:string|null,key:string,shipment:MissingPickupShipment,now=Date.now()){
  if(!Number.isSafeInteger(shipment.paidAt)||shipment.paidAt<=0||shipment.paidAt>shipment.registeredAt)return null;
  const snapshot=signedDeliverySnapshot(raw,signature,key,shipment,now);
  if(!snapshot)return null;
  let earliest:number|null=null;
  for(const event of snapshot.events){
    const t=pickupTime(event);
    if(t!==null&&t>=shipment.registeredAt&&t<snapshot.deliveredAt&&now-t<=7*86400_000&&
      (earliest===null||t<earliest))earliest=t;
  }
  return earliest;
}
