import {z} from 'zod';
import {checkoutRoute} from '@/lib/official-checkout-policy';
import {account,admin,endpoint,RequestError,requireMarketplaceAccess,viewer} from '@/lib/server';
import {assertMarketplaceCanBroadcast} from '@/lib/marketplace-moderation';
import {readMultiSellerSandboxGeneratedOrigin} from '@/lib/soldkicks-multi-seller-auction-sandbox-origin.mjs';

export const dynamic='force-dynamic';
const writeSchema=z.discriminatedUnion('action',[
  z.object({roomId:z.uuid(),action:z.literal('queue'),ids:z.array(z.uuid()).max(12)}).strict(),
  z.object({roomId:z.uuid(),action:z.literal('buy_now'),ids:z.array(z.uuid()).max(1)}).strict(),
]);

function requireFeature(){
  if(process.env.SOLDKICKS_LIVE_ROOM_MERCH!=='enabled')throw new RequestError('Live room items are unavailable.',404);
}

async function requireRoomScope(request:Request,roomId:string){
  if(process.env.VERCEL_ENV==='production')return;
  const origin=readMultiSellerSandboxGeneratedOrigin(process.env);
  const unavailable=()=>new RequestError('Live room items are unavailable.',404);
  if(!origin||new URL(request.url).origin!==origin)throw unavailable();
  const {data,error}=await admin().rpc('soldkicks_live_room_merch_sandbox_attest',{p_room:roomId,p_origin:origin});
  if(error||data!==true)throw unavailable();
}

export const GET=endpoint(async(request)=>{
  requireFeature();
  const url=new URL(request.url);
  const roomId=z.uuid().parse(url.searchParams.get('roomId'));
  await requireRoomScope(request,roomId);
  const host=url.searchParams.get('view')==='host'?await viewer():null;
  if(host?.is_anonymous)throw new RequestError('Log in to manage live room items.',401);
  const {data,error}=await admin().rpc('soldkicks_live_room_merch_read',{p_room:roomId,p_host:host?.id??null});
  if(error)throw error;
  if(!data)throw new RequestError('Live room items are unavailable.',404);
  // This is a presentation decision only; the checkout endpoint independently
  // enforces its payment mode, buyer access, listing kind and reservation lock.
  return {...data,checkoutEnabled:data.presentationOnly!==true&&checkoutRoute(process.env,{is_official:false,listing_type:'buy_now'})==='configured'};
},true);

export const POST=endpoint(async(request)=>{
  requireFeature();
  const payload=writeSchema.parse(await request.json());
  await requireRoomScope(request,payload.roomId);
  const seller=await account();
  await requireMarketplaceAccess(seller.id,true);
  await assertMarketplaceCanBroadcast(seller.id);
  const {data,error}=await admin().rpc('soldkicks_live_room_merch_write',{
    p_room:payload.roomId,p_host:seller.id,p_action:payload.action,p_ids:payload.ids,
  });
  if(error)throw error;
  if(data!==true)throw new RequestError('These selections are no longer available. Refresh and choose from your inventory.',409);
  return {saved:true};
});
