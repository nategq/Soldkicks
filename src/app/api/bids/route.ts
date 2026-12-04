import {z} from 'zod';
import {buyerCard} from '@/lib/buyer-card';
import {auctionPayEnabled,placeFundedLiveBid} from '@/lib/live-auction-payment';
import {account,admin,endpoint,RequestError} from '@/lib/server';
import {storefrontTestCardRequired} from '@/lib/storefront-bid-window';

export const POST=endpoint(async request=>{
  const buyer=await account();
  const {listingId,roomId,amountCents,roundStartedAt}=z.object({listingId:z.uuid(),roomId:z.uuid().optional(),
    amountCents:z.number().int().min(500).max(1000000).optional(),roundStartedAt:z.string().max(64).optional()}).parse(await request.json());
  const client=admin();
  const listing=await client.from('sneaker_listings').select('listing_type,live_auto_payment,storefront_starts_at,storefront_duration_seconds,ends_at').eq('id',listingId).maybeSingle();
  if(listing.error) throw listing.error;
  if(listing.data?.storefront_duration_seconds!=null){
    if(roomId)throw new RequestError('Storefront bids are separate from Live Room auctions.',409);
    if(process.env.STRIPE_MODE!=='test')throw new RequestError('Storefront bidding is only available in Preview.',409);
    const now=Date.now();
    if(!listing.data.storefront_starts_at||!listing.data.ends_at||Date.parse(listing.data.storefront_starts_at)>now||Date.parse(listing.data.ends_at)<=now)
      throw new RequestError('This storefront bid is closed or not open yet.',409);
    if(!amountCents)throw new RequestError('Refresh this listing to see the current bid amount.',409);
    if(!await buyerCard(buyer))throw new RequestError(storefrontTestCardRequired,409);
    const {data,error}=await client.rpc('place_storefront_bid',{p_listing:listingId,p_user:buyer.id,p_amount_cents:amountCents});
    if(error?.code==='P0001')throw new RequestError(error.message,409);
    if(error)throw error;
    return data;
  }
  if(roomId){
    if(listing.data?.listing_type==='live_auction'&&listing.data.live_auto_payment){
      if(!auctionPayEnabled())throw new RequestError('This auction is temporarily paused',503);
      if(!amountCents||!roundStartedAt||!Number.isFinite(Date.parse(roundStartedAt)))
        throw new RequestError('Refresh the live auction to see the current bid amount',409);
      return await placeFundedLiveBid(buyer,listingId,roomId,roundStartedAt,amountCents);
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
