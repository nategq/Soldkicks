'use client';
import ListingCard,{useClock} from '@/components/ListingCard';
import type {Listing} from '@/lib/market';

export default function FeaturedSneaker({item,userId}:{item:Listing;userId:string|null}){
  const now=useClock();
  return <ListingCard key={item.id} item={item} now={now} userId={userId} saveHref={'/sellers/'+item.seller_id+'?listing='+encodeURIComponent(item.id)}/>;
}
