import {admin} from '@/lib/server';
import {parseCarrierAttestation,previewCarrierConfig,readLimitedCarrierBody,verifiedCarrierSignature} from '@/lib/marketplace-preview-carrier';

export const dynamic='force-dynamic';
const noStore={'Cache-Control':'no-store'};
function reply(status:number,message:string){
  return Response.json(status===200?{result:message}:{error:message},{status,headers:noStore});
}

export async function POST(request:Request){
  const config=previewCarrierConfig(process.env);
  if(!config)return reply(404,'Not found');
  if(request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')return reply(415,'JSON required');
  const now=Date.now();
  try{
    const body=await readLimitedCarrierBody(request);
    if(!body)return reply(413,'Invalid request size');
    if(!verifiedCarrierSignature(config.secret,request.headers.get('x-soldkicks-carrier-timestamp'),
      request.headers.get('x-soldkicks-carrier-signature'),body,Math.floor(now/1000)))return reply(401,'Unauthorized');
    const event=parseCarrierAttestation(JSON.parse(body.toString('utf8')),config.provider,now);
    if(!event)return reply(400,'Invalid carrier event');
    const {data,error}=await admin().rpc('marketplace_preview_accept_carrier_event',{
      p_provider:event.provider,p_event:event.eventId,p_order:event.orderId,p_carrier:event.carrier,
      p_tracking:event.trackingNumber,p_status:event.status,p_at:event.occurredAt,
    });
    if(error)return reply(503,'Could not record event');
    if(data==='accepted'||data==='replay')return reply(200,data);
    return reply(409,'Unmatched or conflicting event');
  }catch(error){return reply(error instanceof SyntaxError?400:503,'Could not record event');}
}
