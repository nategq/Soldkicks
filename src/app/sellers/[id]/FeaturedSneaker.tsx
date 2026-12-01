'use client';
import Link from 'next/link';
import ListingCard,{useClock} from '@/components/ListingCard';
import type {Listing} from '@/lib/market';

export default function FeaturedSneaker({item,userId}:{item:Listing;userId:string|null}){
  const now=useClock();
  return <>
    <ListingCard key={item.id} item={item} now={now} userId={userId}/>
    {item.listing_type==='live_auction'&&item.stream_id&&
      <Link className="button" href={'/live/'+item.stream_id}>View live auction</Link>}
  </>;
}
