import {after} from 'next/server';
import {z} from 'zod';
import {buyerCard} from '@/lib/buyer-card';
import {auctionPayEnabled,placeFundedLiveBid,releaseUnusedLiveBidHolds} from '@/lib/live-auction-payment';
import {account,admin,endpoint,RequestError} from '@/lib/server';

export const POST=endpoint(async request=>{
  const buyer=await account();
  const {listingId,roomId,amountCents,roundStartedAt}=z.object({listingId:z.uuid(),roomId:z.uuid().optional(),
    amountCents:z.number().int().min(500).max(1000000).optional(),roundStartedAt:z.string().max(64).optional()}).parse(await request.json());
  const client=admin();
  if(roomId){
    const listing=await client.from('sneaker_listings').select('listing_type,live_auto_payment').eq('id',listingId).maybeSingle();
    if(listing.error) throw listing.error;
    if(listing.data?.listing_type==='live_auction'&&listing.data.live_auto_payment){
      if(!auctionPayEnabled())throw new RequestError('This auction is temporarily paused',503);
      if(!amountCents||!roundStartedAt||!Number.isFinite(Date.parse(roundStartedAt)))
        throw new RequestError('Refresh the live auction to see the current bid amount',409);
      const bid=await placeFundedLiveBid(buyer,listingId,roomId,roundStartedAt,amountCents);
      after(async()=>{await releaseUnusedLiveBidHolds(listingId).catch(()=>null);});
      return bid;
    }
    if(listing.data?.listing_type==='live_auction' && !await buyerCard(buyer)){
      throw new RequestError('Save a card in your profile before bidding live',409);
    }
  }
  const {data,error}=await client.rpc('place_bid',{p_listing:listingId,p_user:buyer.id,p_room:roomId??null});
  if (error?.code==='P0001') throw new RequestError(error.message,409);
  if (error) throw error;
  return data;
});
