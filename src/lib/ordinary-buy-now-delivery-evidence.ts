import {createHash,timingSafeEqual} from 'node:crypto';

type BoundShipment=Readonly<{tag:string;trackingNumber:string;carrierCode:number;registeredAt:number;pickupAt:number|null}>;
const verifiedDelivery:unique symbol=Symbol('ordinary signed delivery');
const record=(v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;

function deliveryTime(event:unknown){
  const row=record(event);
  if(row?.stage!=='Delivered'||row.sub_status!=='Delivered_Other'||typeof row.time_utc!=='string'||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(row.time_utc))return null;
  const time=Date.parse(row.time_utc);
  return Number.isSafeInteger(time)&&new Date(time).toISOString().slice(0,19)===row.time_utc.slice(0,19)?time:null;
}

// Provider-disconnected release evidence for a previously verified, bound
// shipment. This never mutates a shipment, order, payment, or payout.
export function ordinarySignedDeliveryEvidence(raw:Uint8Array,signature:string|null,key:string,shipment:BoundShipment,now=Date.now()){
  if(!raw.length||raw.length>256*1024||!key||key.length>512||/\s/.test(key)||!signature||
    !/^[a-f\d]{64}$/i.test(signature)||!/^skord_[a-z0-9]{32,64}$/.test(shipment.tag)||
    !/^[a-z\d]{4,80}$/i.test(shipment.trackingNumber)||!Number.isSafeInteger(shipment.carrierCode)||shipment.carrierCode<=0||
    shipment.pickupAt===null||![now,shipment.registeredAt,shipment.pickupAt].every(Number.isSafeInteger)||
    shipment.registeredAt<=0||shipment.pickupAt<shipment.registeredAt||shipment.pickupAt>=now)return null;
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
    if(deliveredAt===null||deliveredAt<=shipment.pickupAt||deliveredAt>now||now-deliveredAt>7*86400_000)return null;
    const matched=providers.map(record).filter(p=>record(p?.provider)?.key===shipment.carrierCode);
    if(matched.length!==1||!Array.isArray(matched[0]?.events)||!matched[0].events.some(e=>deliveryTime(e)===deliveredAt))return null;
    return { [verifiedDelivery]:true,deliveredAt,reference:createHash('sha256')
      .update(JSON.stringify([shipment.tag,shipment.carrierCode,shipment.registeredAt,shipment.pickupAt,deliveredAt])).digest('hex') };
  }catch{return null;}
}
