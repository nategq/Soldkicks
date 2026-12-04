import Link from 'next/link';
import MarketplaceBrowse from '@/components/MarketplaceBrowse';
import type {MarketParams} from '@/lib/inventory-feed';

export default async function Browse({searchParams}:{searchParams:Promise<MarketParams>}){
  return <><p className="mb-3 text-sm"><Link className="underline" href="/auction-rules">Auction Rules</Link></p>
    <MarketplaceBrowse params={await searchParams} view="auctions"/></>;
}
