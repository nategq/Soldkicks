import {appShareImage} from '@/lib/app-sharing';
import type {Metadata} from 'next';
import Link from 'next/link';
import MarketplaceBrowse from '@/components/MarketplaceBrowse';
import type {MarketParams} from '@/lib/inventory-feed';

export const metadata:Metadata={title:'Sneaker Auction Listings & Status',description:'Browse timed sneaker auction listings and check their status and rules. Preview auctions do not accept real payments.',alternates:{canonical:'/auctions'},openGraph:{title:'Sneaker Auction Listings & Status',description:'Browse timed sneaker auction listings and check their status and rules. Preview auctions do not accept real payments.',url:'/auctions',siteName:'SoldKicks',images:[appShareImage]},twitter:{card:'summary_large_image',title:'Sneaker Auction Listings & Status',description:'Browse timed sneaker auction listings and check their status and rules. Preview auctions do not accept real payments.',images:[appShareImage]}};

export default async function Browse({searchParams}:{searchParams:Promise<MarketParams>}){
  return <><div className="mb-3 space-y-1 text-sm">
    <p className="muted">Timed auctions run on a listing countdown; live auctions happen in a seller’s Live Room. Verified sellers can create eligible listings. Check each auction’s status before bidding; Preview auctions don’t accept real payments.</p>
    <div className="flex flex-wrap gap-4"><Link className="underline" href="/auction-rules">Auction Rules</Link><Link className="underline" href="/live-rooms">Live Rooms</Link></div>
    </div>
    <MarketplaceBrowse params={await searchParams} view="auctions"/></>;
}
