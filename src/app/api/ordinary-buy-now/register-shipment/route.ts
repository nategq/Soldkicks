import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {admin,RequestError} from '@/lib/server';
import {ordinaryConfig} from '@/lib/ordinary-buy-now-runtime';
import {readLimitedCarrierBody} from '@/lib/marketplace-preview-carrier';
import {sellerTrackingEnabled} from '@/lib/ordinary-shipment-submission';

function hasRegistrarAccess(request:Request){
  const key=process.env.ORDINARY_BUY_NOW_SHIPMENT_REGISTRAR_TOKEN;
  const input=request.headers.get('authorization');
  const digest=(value:string)=>createHash('sha256').update(value).digest();
  return !!key&&key.length>=32&&!!input&&timingSafeEqual(digest(input),digest('Bearer '+key));
}

// Only authenticated operations may inspect the review queue. No buyer PII
// or payment-provider identifiers are returned by this endpoint.
export async function GET(request:Request){
  try{
    const config=ordinaryConfig();
    if(!sellerTrackingEnabled()||new URL(request.url).origin!==config.origin)return new Response(null,{status:404});
    if(!hasRegistrarAccess(request))return new Response(null,{status:401});
    const db=admin();
    const [pending,reconciliation]=await Promise.all([
      db.from('ordinary_buy_now_orders')
        .select('id,seller_tracking_number,seller_tracking_carrier,seller_tracking_submitted_at')
        .eq('livemode',config.livemode).eq('state','paid').is('hold_reason',null)
        .not('shipping','is',null).is('registered_at',null).not('seller_tracking_submitted_at','is',null)
        .order('seller_tracking_submitted_at',{ascending:true}).order('id',{ascending:true}).limit(50),
      // Binding precedes 17TRACK acceptance. Until a signed pickup is recorded,
      // keep the exact bound pair visible for an operator to verify or resume.
      // A row here does not claim that the provider rejected or accepted it.
      db.from('ordinary_buy_now_orders')
        .select('id,tracking_number,carrier_code,registered_at')
        .eq('livemode',config.livemode).eq('state','paid').is('hold_reason',null)
        .not('shipping','is',null).not('registered_at','is',null).is('pickup_at',null)
        .not('tracking_number','is',null).not('carrier_code','is',null).not('tracking_tag','is',null)
        .order('registered_at',{ascending:true}).order('id',{ascending:true}).limit(50),
    ]);
    if(pending.error||reconciliation.error)return new Response(null,{status:503});
    return Response.json({pending:pending.data,reconciliation:reconciliation.data},{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return new Response(null,{status:error instanceof RequestError?error.status:503});}
}

// Trusted shipping operations only. This endpoint does not buy labels or call
// 17TRACK. The registrar must first verify a platform-issued label matches the
// ship-to for this paid order, then register with 17TRACK using our returned tag.
export async function POST(request:Request) {
  try{
    const config=ordinaryConfig();
    if(!hasRegistrarAccess(request))return new Response(null,{status:401});
    const raw=await readLimitedCarrierBody(request,4096);
    if(!raw)return new Response(null,{status:400});
    const {orderId,trackingNumber,carrierCode}=z.object({
      orderId:z.uuid(),trackingNumber:z.string().regex(/^[A-Za-z0-9]{4,80}$/).transform(v=>v.toUpperCase()),
      carrierCode:z.number().int().positive().max(2147483647),
    }).strict().parse(JSON.parse(raw.toString('utf8')));
    const db=admin();
    const now=new Date().toISOString();
    const {data,error}=await db.from('ordinary_buy_now_orders').update({
      tracking_number:trackingNumber,carrier_code:carrierCode,tracking_tag:'skord_'+randomBytes(24).toString('hex'),registered_at:now,
    }).eq('id',orderId).eq('livemode',config.livemode).eq('state','paid').is('hold_reason',null).is('registered_at',null)
      .not('shipping','is',null).select('tracking_tag').maybeSingle();
    if(error)return new Response(null,{status:error.code==='23505'?409:503});
    if(data)return Response.json({tag:data.tracking_tag});
    const prior=await db.from('ordinary_buy_now_orders').select('tracking_tag')
      .eq('id',orderId).eq('livemode',config.livemode).eq('state','paid').is('hold_reason',null)
      .eq('tracking_number',trackingNumber).eq('carrier_code',carrierCode).maybeSingle();
    return prior.data?.tracking_tag?Response.json({tag:prior.data.tracking_tag}):new Response(null,{status:prior.error?503:409});
  }catch(error){
    return new Response(null,{status:error instanceof RequestError?error.status:error instanceof z.ZodError||error instanceof SyntaxError?400:503});
  }
}
