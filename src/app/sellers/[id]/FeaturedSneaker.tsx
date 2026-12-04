'use client';
import Link from 'next/link';
import ListingBidInquiries from '@/components/ListingBidInquiries';
import ListingCard from '@/components/ListingCard';
import type {Listing} from '@/lib/market';
import {sellerCatalogHref} from '@/lib/seller-catalog-navigation';

export default function FeaturedSneaker({item,userId,now}:{item:Listing;userId:string|null;now:number}){
  const mayAsk=Boolean(!item.is_official&&item.listing_type==='timed_auction'&&item.status==='active'
    &&item.storefront_bid_messages_enabled&&item.storefront_starts_at&&Date.parse(item.storefront_starts_at)<=now
    &&item.ends_at&&Date.parse(item.ends_at)>now&&userId!==item.seller_id);
  return <>
    <ListingCard key={item.id} item={item} now={now} userId={userId} saveHref={sellerCatalogHref(item.is_official?'/marketplace':'/sellers/'+item.seller_id,item.id,1,'featured')}/>
    {mayAsk&&(userId?<ListingBidInquiries key={item.id} listingId={item.id} mode="buyer"/>:
      <Link className="button" href="/login">Log in to ask the seller</Link>)}
  </>;
}
