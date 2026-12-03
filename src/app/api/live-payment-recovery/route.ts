import {z} from 'zod';
import {account,admin,endpoint,RequestError,stripe,viewer} from '@/lib/server';

const activeMode=()=>process.env.STRIPE_MODE==='live';

export async function GET(request:Request){
  const seller=await viewer();
  if(!seller) return Response.json({error:'Log in to continue'},{status:401});
  const parsed=z.uuid().optional().safeParse(new URL(request.url).searchParams.get('roomId')??undefined);
  if(!parsed.success) return Response.json({error:'Invalid room'},{status:400});
  const query=admin().from('orders').select('id,sneaker_title,sneaker_listings!inner(stream_id,status)')
    .eq('seller_id',seller.id).eq('is_official',false).eq('payment_livemode',activeMode())
    .not('live_payment_declined_at','is',null).is('live_payment_relisted_at',null)
    .in('status',['pending','expired']).eq('sneaker_listings.status','active')
    .order('live_payment_declined_at',{ascending:false}).limit(20);
  if(parsed.data) query.eq('sneaker_listings.stream_id',parsed.data);
  const {data,error}=await query;
  if(error) return Response.json({error:'Payment alerts are unavailable'},{status:503});
  return Response.json(data.map(order=>({id:order.id,title:order.sneaker_title||'Winning live auction'})),
    {headers:{'Cache-Control':'private, no-store'}});
}

export const POST=endpoint(async request=>{
  const seller=await account();
  if(!seller.seller_verified) throw new RequestError('Complete seller verification first',403);
  const {orderId}=z.object({orderId:z.uuid()}).strict().parse(await request.json());
  const client=admin();
  const {data:order,error}=await client.from('orders').select('stripe_session_id')
    .eq('id',orderId).eq('seller_id',seller.id).eq('is_official',false)
    .eq('payment_livemode',activeMode()).not('live_payment_declined_at','is',null)
    .is('live_payment_relisted_at',null).in('status',['pending','expired']).maybeSingle();
  if(error) throw error;
  if(!order?.stripe_session_id) throw new RequestError('This checkout is no longer eligible for restart.',409);
  const billing=stripe();
  const sessionId=order.stripe_session_id;
  const readSession=()=>billing.checkout.sessions.retrieve(sessionId,{expand:['payment_intent']});
  let session=await readSession();
  function checkUnpaid(){
    const intent=session.payment_intent;
    if(session.livemode!==activeMode() || session.metadata?.order_id!==orderId ||
       session.mode!=='payment'||session.status==='complete'||session.payment_status!=='unpaid' ||
       typeof intent==='string' || (intent && !['requires_payment_method','canceled'].includes(intent.status))){
      throw new RequestError('This payment is no longer declined or is being processed. Refresh your orders.',409);
    }
  }
  checkUnpaid();
  if(session.status==='open'){
    try{await billing.checkout.sessions.expire(session.id);}
    catch{
      // A concurrent seller action or natural expiration can win this race.
      session=await readSession();
      if(session.status!=='expired') throw new RequestError('Stripe could not close this checkout. No auction was restarted.',409);
    }
    session=await readSession();
  }
  checkUnpaid();
  if(session.status!=='expired') throw new RequestError('Stripe has not closed this checkout yet.',409);
  const {data,error:restartError}=await client.rpc('restart_declined_live_bid',{
    p_order:orderId,p_seller:seller.id,p_session:session.id,
  });
  if(restartError?.code==='P0001') throw new RequestError(restartError.message,409);
  if(restartError) throw restartError;
  return {restarted:data===true};
});
