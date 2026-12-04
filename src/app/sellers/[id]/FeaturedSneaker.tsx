'use client';
import ListingCard from '@/components/ListingCard';
import type {Listing} from '@/lib/market';

export default function FeaturedSneaker({item,userId,now}:{item:Listing;userId:string|null;now:number}){
  return <ListingCard key={item.id} item={item} now={now} userId={userId} saveHref={'/sellers/'+item.seller_id+'?listing='+encodeURIComponent(item.id)}/>;
}
