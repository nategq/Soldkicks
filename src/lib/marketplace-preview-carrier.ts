import {createHmac,timingSafeEqual} from 'node:crypto';

type Env=Record<string,string|undefined>;
type ReleaseMode='accepted-scan'|'delivery-grace';
type PreviewCarrierConfig={provider:string;secret:string;workerSecret:string;mode:ReleaseMode;graceMilliseconds:number};
export type CarrierEventStatus='label_created'|'accepted'|'in_transit'|'delivered'|'exception'|'returned'|'canceled';
const carrierState=new Set(['label_created','accepted','in_transit','delivered','exception','returned','canceled']);
export const carrierSigningVersion='soldkicks-carrier-attestation-v1';
export const carrierSignatureWindowSeconds=300;
const limitEvidenceAge=14*24*60*60*1000;

export function previewCarrierConfig(env:Env):PreviewCarrierConfig|null{
  const provider=env.MARKETPLACE_PREVIEW_CARRIER_PROVIDER?.trim();
  const secret=env.MARKETPLACE_PREVIEW_CARRIER_SECRET?.trim();
  const workerSecret=env.MARKETPLACE_PREVIEW_RELEASE_WORKER_SECRET?.trim();
  const mode=env.MARKETPLACE_PREVIEW_RELEASE_POLICY??'delivery-grace';
  const grace=env.MARKETPLACE_PREVIEW_DELIVERY_GRACE_HOURS??'48';
  if(env.VERCEL_ENV!=='preview'||env.STRIPE_MODE!=='test'||env.MARKETPLACE_PREVIEW_TRANSFERS!=='enabled'||
    env.MARKETPLACE_PREVIEW_CARRIER_RELEASE!=='enabled'||!provider||!secret||!workerSecret||
    secret.length<32||workerSecret.length<32||secret===workerSecret||
    !/^[a-z0-9][a-z0-9_-]{1,31}$/.test(provider)||
    (mode!=='accepted-scan'&&mode!=='delivery-grace')||!/^\d{1,3}$/.test(grace)||Number(grace)<1||Number(grace)>168)return null;
  return {provider,secret,workerSecret,mode,graceMilliseconds:Number(grace)*60*60*1000};
}

export function hasVerifiedManualPayoutSchedule(settings:{payments?:{payouts?:{schedule?:{interval?:string|null}|null}|null}|null}){
  return settings.payments?.payouts?.schedule?.interval==='manual';
}

export function validReleaseWorkerAuth(secret:string,provided:string|null){
  if(!provided||provided.length>1024)return false;
  const expected=Buffer.from('Bearer '+secret);
  const actual=Buffer.from(provided);
  return actual.length===expected.length&&timingSafeEqual(actual,expected);
}

export function carrierSignature(secret:string,timestamp:string,body:Uint8Array){
  return createHmac('sha256',secret).update(carrierSigningVersion+'.'+timestamp+'.').update(body).digest('hex');
}

export function verifiedCarrierSignature(secret:string,timestamp:string|null,signature:string|null,body:Uint8Array,now:number){
  if(!timestamp||!signature||!/^\d{10}$/.test(timestamp)||!/^v1=[a-f0-9]{64}$/.test(signature)||
    Math.abs(now-Number(timestamp))>carrierSignatureWindowSeconds)return false;
  const expected=Buffer.from(carrierSignature(secret,timestamp,body),'hex');
  const supplied=Buffer.from(signature.slice(3),'hex');
  return timingSafeEqual(expected,supplied);
}

type JsonObj=Record<string,unknown>;
const idPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function parseCarrierAttestation(payload:unknown,provider:string,now:number){
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return null;
  const value=payload as JsonObj;
  const fields=['provider','eventId','orderId','carrier','trackingNumber','status','occurredAt'];
  if(Object.keys(value).some(key=>!fields.includes(key))||Object.keys(value).length!==fields.length||
    value.provider!==provider||typeof value.eventId!=='string'||!/^[a-zA-Z0-9_-]{1,115}$/.test(value.eventId)||
    typeof value.orderId!=='string'||!idPattern.test(value.orderId)||
    typeof value.carrier!=='string'||!['USPS','UPS','FedEx'].includes(value.carrier)||
    typeof value.trackingNumber!=='string'||!/^[A-Z0-9-]{5,48}$/.test(value.trackingNumber)||
    typeof value.status!=='string'||!carrierState.has(value.status)||
    typeof value.occurredAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value.occurredAt))return null;
  const time=Date.parse(value.occurredAt);
  if(!Number.isFinite(time)||time<now-limitEvidenceAge||time>now+carrierSignatureWindowSeconds*1000)return null;
  return {provider,eventId:value.eventId,orderId:value.orderId.toLowerCase(),carrier:value.carrier,
    trackingNumber:value.trackingNumber,status:value.status as CarrierEventStatus,occurredAt:new Date(time).toISOString()};
}

type ReleaseEvidence={
  shipmentStatus:string;
  paymentLivemode:boolean|null;
  hasRefundOrDispute:boolean;
  hasCarrierException:boolean;
  acceptedAt:string|null;
  deliveredAt:string|null;
};

export function eligibleCarrierRelease(evidence:ReleaseEvidence,mode:ReleaseMode,grace:number,now:number){
  if(evidence.paymentLivemode!==false||!['shipped','delivered'].includes(evidence.shipmentStatus)||
    evidence.hasRefundOrDispute||evidence.hasCarrierException)return false;
  const acceptance=Date.parse(evidence.acceptedAt??'');
  const acceptanceAge=now-acceptance;
  if(!Number.isFinite(acceptanceAge)||acceptanceAge<0||acceptanceAge>limitEvidenceAge)return false;
  if(mode==='accepted-scan')return true;
  const delivery=Date.parse(evidence.deliveredAt??'');
  const deliveryAge=now-delivery;
  return Number.isFinite(delivery) && delivery>=acceptance && deliveryAge>=grace && deliveryAge<=limitEvidenceAge;
}

export async function readLimitedCarrierBody(request:Request,limit=8192){
  const declared=Number(request.headers.get('content-length')??'0');
  if(!Number.isFinite(declared)||declared<0||declared>limit)return null;
  const reader=request.body?.getReader();
  if(!reader)return null;
  const parts:Uint8Array[]=[];
  let size=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>limit){void reader.cancel().catch(()=>{});return null;}
    parts.push(value);
  }
  return Buffer.concat(parts);
}
