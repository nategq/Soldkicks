import {z} from 'zod';
import {winnerAuctionPreview,winnerRehearsalEntry} from '@/lib/seller-direct-auction-winner-charge.mjs';
import {auctionPayEnabled,processLiveWinner,releaseNow} from '@/lib/live-auction-payment';
import {assertMarketplaceCanBroadcast} from '@/lib/marketplace-moderation';
import {account,admin,endpoint,RequestError,requireMarketplaceAccess,video} from '@/lib/server';

const schema=z.discriminatedUnion('action',[
  z.object({action:z.literal('prepare'),title:z.string().trim().min(1).max(100)}),
  z.object({action:z.enum(['start','end']),roomId:z.uuid()}),
  z.object({action:z.literal('start_flash'),roomId:z.uuid(),listingId:z.uuid(),
    seconds:z.union([z.literal(15),z.literal(30),z.literal(60),z.null()]),priceCents:z.number().int().min(500).max(1000000),
    promo:z.string().trim().refine(value=>Array.from(value).length<=40&&!/[\u0000-\u001F\u007F]/u.test(value)).optional()}),
  z.object({action:z.literal('end_flash'),roomId:z.uuid(),listingId:z.uuid()}),
]);

export const POST=endpoint(async request=>{
  const seller=await account();
  const payload=schema.parse(await request.json());
  if(winnerAuctionPreview(process.env)&&(payload.action==='start_flash'||payload.action==='end_flash'))
    throw new RequestError('Use the Sandbox auction panel for this room.',409);
  if(payload.action!=='end')await assertMarketplaceCanBroadcast(seller.id);
  if(payload.action==='start_flash')await requireMarketplaceAccess(seller.id,true);
  if (!seller.seller_verified && payload.action!=='end') throw new RequestError('Complete seller verification in your profile',403);
  const client=admin();
  if (payload.action==='prepare') {
    if(winnerRehearsalEntry(process.env)){
      const stale=await client.rpc('soldkicks_requeue_ended_preparations_qa',{
        p_seller:seller.id,p_account:process.env.SOLDKICKS_CONNECT_SANDBOX_SELLER,
      });
      if(stale.error)throw stale.error;
    }
    let {data:room,error}=await client.from('live_streams').select('*').eq('seller_id',seller.id).neq('status','ended').maybeSingle();
    if (error) throw error;
    if (!room) {
      ({data:room,error}=await client.from('live_streams').insert({seller_id:seller.id,title:payload.title}).select().single());
      if(error?.code==='P0001')throw new RequestError(error.message,403);
      if (error) throw error;
    }
    const stream=video();
    await stream.upsertUsers([{id:seller.id,name:seller.username}]);
    const call=stream.video.call('livestream',room!.id);
    await call.getOrCreate({data:{created_by_id:seller.id}});
    const current=await client.from('live_streams').select('status').eq('id',room!.id).single();
    if(current.error||!current.data||current.data.status==='ended'){
      await call.end().catch(()=>undefined);
      if(current.error)throw current.error;
      throw new RequestError('This Live Room is closed',409);
    }
    return room;
  }
  const {data:room,error}=await client.from('live_streams').select('*').eq('id',payload.roomId).eq('seller_id',seller.id).maybeSingle();
  if (error) throw error;
  if(room&&payload.action==='end'&&winnerRehearsalEntry(process.env)){
    // Exact Preview-only finish path: no legacy winner processing, release,
    // settlement or Stripe side effects, even when the room already ended.
    const candidate=await client.rpc('soldkicks_finish_rehearsal_room_qa',{
      p_room:room.id,p_seller:seller.id,p_account:process.env.SOLDKICKS_CONNECT_SANDBOX_SELLER,
    });
    if(candidate.error)throw candidate.error;
    if(typeof candidate.data?.listingRequeued!=='boolean')
      throw new RequestError('This auction cannot be safely cleared yet. Cancel an open round or wait for reconciliation.',409);
    await video().video.call('livestream',room.id).end();
    return {id:room.id,listingRequeued:candidate.data.listingRequeued};
  }
  if(room?.status==='ended' && payload.action==='end'){
    await video().video.call('livestream',room.id).end();
    return {id:room.id};
  }
  if (!room || room.status==='ended') throw new RequestError('Room is closed',409);
  if(payload.action==='start_flash' && payload.promo && typeof room.auction_promo!=='string'){
    throw new RequestError('Auction promos are not enabled yet. Clear the promo to start.',503);
  }
  if (payload.action==='start_flash'||payload.action==='end_flash') {
    const args={p_room:room.id,p_seller:seller.id,p_listing:payload.listingId};
    const result=payload.action==='start_flash'
      ?await (auctionPayEnabled()
        ?client.rpc('start_automatic_flash_bid',{...args,p_seconds:payload.seconds,p_price_cents:payload.priceCents,p_promo:payload.promo??''})
        :payload.promo===undefined||typeof room.auction_promo!=='string'
        ?client.rpc('start_flash_bid',{...args,p_seconds:payload.seconds,p_price_cents:payload.priceCents})
        :client.rpc('start_flash_bid_with_promo',{...args,p_seconds:payload.seconds,p_price_cents:payload.priceCents,p_promo:payload.promo}))
      :await client.rpc('end_flash_bid',args);
    if(result.error?.code==='P0001') throw new RequestError(result.error.message,409);
    if(result.error) throw result.error;
    const [payment]=payload.action==='end_flash'?await Promise.all([
      result.data===null?null:processLiveWinner(payload.listingId).catch(()=>null),
      releaseNow(payload.listingId),
    ]):[null];
    return {id:room.id,winningBidCents:result.data,payment};
  }
  const call=video().video.call('livestream',room.id);
  if(payload.action==='end'){
    // Close in the database first so an active funded timer cannot be interrupted.
    const {error:finishError}=await client.rpc('finish_live_room',{p_room:room.id,p_seller:seller.id});
    if(finishError?.code==='P0001')throw new RequestError(finishError.message,409);
    if(finishError) throw finishError;
    await Promise.all([
      call.end(),
      ...(room.pinned_listing_id?[releaseNow(room.pinned_listing_id),processLiveWinner(room.pinned_listing_id).catch(()=>null)]:[]),
    ]);
    return {id:room.id};
  }
  if(!winnerRehearsalEntry(process.env)){
    const {data:inventory,error:inventoryError}=await client.from('sneaker_listings')
      .select('id').eq('seller_id',seller.id).eq('status','queued').eq('listing_type','live_auction').limit(1);
    if(inventoryError) throw inventoryError;
    if(!inventory?.length) throw new RequestError('Queue a live-only sneaker before broadcasting',409);
  }
  await call.goLive();
  // Revalidate eligibility in the database under the moderation profile/room
  // locks after Stream returns, then compensating-end a racing remote start.
  const started=await client.rpc('start_marketplace_live_room',{p_room:room.id,p_seller:seller.id});
  if(started.error||started.data!==true){
    await call.end().catch(()=>undefined);
    if(started.error?.code==='P0001')throw new RequestError(started.error.message,403);
    if(started.error)throw started.error;
    throw new RequestError('This Live Room is closed',409);
  }
  return {id:room.id};
});
