import {z} from 'zod';
import {admin,endpoint,RequestError,viewer} from '@/lib/server';
import {processLiveWinner,releaseNow,stripeLiveMode} from '@/lib/live-auction-payment';

async function participant(listingId:string,userId:string){
  const result=await admin().from('sneaker_listings').select('seller_id,high_bidder_id,live_auto_payment')
    .eq('id',listingId).maybeSingle();
  if(result.error)throw result.error;
  const item=result.data;
  return Boolean(item?.live_auto_payment&&(item.seller_id===userId||item.high_bidder_id===userId));
}
export async function GET(request:Request){
  const user=await viewer();
  if(!user)return Response.json({error:'Log in to continue'},{status:401});
  const id=z.uuid().safeParse(new URL(request.url).searchParams.get('listingId'));
  if(!id.success)return Response.json({error:'Invalid listing'},{status:400});
  if(!await participant(id.data,user.id))return Response.json({error:'Auction unavailable'},{status:404});
  const res=await admin().from('orders').select('id,live_auction_payments!inner(state)')
    .eq('listing_id',id.data).eq('payment_livemode',stripeLiveMode()).in('status',['pending','awaiting_shipment','shipped','delivered'])
    .order('created_at',{ascending:false}).limit(1).maybeSingle();
  if(res.error)return Response.json({error:'Payment status unavailable'},{status:503});
  const joined=res.data?.live_auction_payments;
  const current=Array.isArray(joined)?joined[0]:joined;
  return Response.json({state:current?.state??null,orderId:res.data?.id??null},{headers:{'Cache-Control':'private, no-store'}});
}
export const POST=endpoint(async request=>{
  const user=await viewer();
  if(!user)throw new RequestError('Log in to continue',401);
  const {listingId}=z.object({listingId:z.uuid()}).strict().parse(await request.json());
  if(!await participant(listingId,user.id))throw new RequestError('Auction unavailable',404);
  const [state]=await Promise.all([processLiveWinner(listingId),releaseNow(listingId)]);
  return {state};
});
