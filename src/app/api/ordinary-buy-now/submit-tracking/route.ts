import {z} from 'zod';
import {admin,RequestError} from '@/lib/server';
import {ordinaryActor,ordinarySettings} from '@/lib/ordinary-buy-now-runtime';
import {ordinaryTrackingSubmission,sellerTrackingEnabled} from '@/lib/ordinary-shipment-submission';
import {readLimitedCarrierBody} from '@/lib/marketplace-preview-carrier';

export async function POST(request:Request){
  try{
    const config=ordinarySettings();
    if(!config||!sellerTrackingEnabled())return new Response(null,{status:404});
    if(request.headers.get('origin')!==config.origin)return new Response(null,{status:403});
    const seller=await ordinaryActor();
    const bytes=await readLimitedCarrierBody(request,4096);
    if(!bytes)return new Response(null,{status:400});
    const input=ordinaryTrackingSubmission.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
    // A seller submission is never proof of shipment and spends no carrier credits.
    // A trusted registrar has to verify the label destination before registering it.
    const {data,error}=await admin().from('ordinary_buy_now_orders').update({
      seller_tracking_number:input.trackingNumber,seller_tracking_carrier:input.carrier,
      seller_tracking_submitted_at:new Date().toISOString(),
    }).eq('id',input.orderId).eq('seller_id',seller.id).eq('livemode',config.livemode)
      .eq('state','paid').is('hold_reason',null).not('shipping','is',null)
      .is('registered_at',null).is('seller_tracking_submitted_at',null).select('id').maybeSingle();
    if(error)return new Response(null,{status:503});
    if(!data)return new Response(null,{status:409});
    return new Response(null,{status:204});
  }catch(error){
    return new Response(null,{status:error instanceof RequestError?error.status:
      error instanceof z.ZodError||error instanceof SyntaxError||error instanceof TypeError?400:503});
  }
}
