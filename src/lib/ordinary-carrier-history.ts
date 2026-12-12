import {createHash,timingSafeEqual} from 'node:crypto';

type OrderProof=Readonly<{
  token:string; trackingNumber:string; carrierCode:number;
  paidAt:number; registeredAt:number; state:string; holdReason:string|null; recordedPickupAt:number|null;
}>;
const utc=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const sevenDays=7*86400_000;
const record=(value:unknown):Record<string,unknown>|null =>
  value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;

function time(value:unknown){
  if(typeof value!=='string'||!utc.test(value))return null;
  const ms=Date.parse(value);
  return Number.isSafeInteger(ms)&&new Date(ms).toISOString().slice(0,19)===value.slice(0,19)?ms:null;
}

// Dormant v2.4 evidence parser. Inputs must come from the pinned server order.
// This is not an authorization to update orders, clear holds, or move funds.
export function ordinaryHistoricalPickupEvidence(
  raw:Uint8Array, sign:string|null, key:string, order:OrderProof, now=Date.now(),
):Readonly<{occurredAt:number;source:'17track-v2.4-history'}>|null {
  if(order.state!=='paid'||order.holdReason!==null||order.recordedPickupAt!==null||
    !raw.length||raw.length>256*1024||!key||key.length>512||/\s/.test(key)||
    !sign||!/^[0-9a-f]{64}$/i.test(sign)||!/^skord_[a-z0-9]{32,64}$/.test(order.token)||
    !/^[a-z0-9]{4,80}$/i.test(order.trackingNumber)||!Number.isSafeInteger(order.carrierCode)||order.carrierCode<=0||
    ![now,order.paidAt,order.registeredAt].every(Number.isSafeInteger)||order.paidAt>order.registeredAt||
    order.registeredAt>now)return null;
  const expected=createHash('sha256').update(raw).update('/').update(key).digest();
  if(!timingSafeEqual(expected,Buffer.from(sign,'hex')))return null;
  try{
    const payload=record(JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(raw)));
    const data=record(payload?.data);
    if(payload?.event!=='TRACKING_UPDATED'||data?.tag!==order.token||data.number!==order.trackingNumber||
      data.carrier!==order.carrierCode)return null;
    const info=record(data.track_info);
    const latest=record(info?.latest_event),status=record(info?.latest_status);
    const laterStatus=(status?.status==='OutForDelivery'&&status.sub_status==='OutForDelivery_Other')||
      (status?.status==='Delivered'&&status.sub_status==='Delivered_Other');
    if(!laterStatus||!status||!latest||latest.stage!==status.status||latest.sub_status!==status.sub_status)return null;
    const latestAt=time(latest.time_utc);
    if(latestAt===null||latestAt>now||latestAt<=order.registeredAt)return null;

    const providers=record(info?.tracking)?.providers;
    if(!Array.isArray(providers)||providers.length>30)return null;
    const bound=providers.map(record).filter(p=>record(p?.provider)?.key===order.carrierCode);
    if(bound.length!==1||!Array.isArray(bound[0]?.events)||bound[0].events.length>1000)return null;
    const pickups=new Set<number>();
    for(const item of bound[0].events){
      const event=record(item);
      if(event?.stage!=='InTransit'||event.sub_status!=='InTransit_PickedUp')continue;
      const occurredAt=time(event.time_utc);
      if(occurredAt===null||occurredAt<order.registeredAt||occurredAt>=latestAt||now-occurredAt>sevenDays)return null;
      pickups.add(occurredAt);
    }
    if(pickups.size!==1)return null;
    return {occurredAt:[...pickups][0],source:'17track-v2.4-history'};
  }catch{return null;}
}
