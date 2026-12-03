import {z} from 'zod';
import {buyerCard} from '@/lib/buyer-card';
import {account,admin,endpoint,RequestError} from '@/lib/server';

export const POST=endpoint(async request=>{
  const buyer=await account();
  const {listingId,roomId}=z.object({listingId:z.uuid(),roomId:z.uuid().optional()}).parse(await request.json());
  const client=admin();
  if(roomId){
    const listing=await client.from('sneaker_listings').select('listing_type').eq('id',listingId).maybeSingle();
    if(listing.error) throw listing.error;
    if(listing.data?.listing_type==='live_auction' && !await buyerCard(buyer)){
      throw new RequestError('Save a card in your profile before bidding live',409);
    }
  }
  const {data,error}=await client.rpc('place_bid',{p_listing:listingId,p_user:buyer.id,p_room:roomId??null});
  if (error?.code==='P0001') throw new RequestError(error.message,409);
  if (error) throw error;
  return data;
});
