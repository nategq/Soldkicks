import MarketplaceBrowse from '@/components/MarketplaceBrowse';
import type {MarketParams} from '@/lib/inventory-feed';

export default async function Browse({searchParams}:{searchParams:Promise<MarketParams>}){
  return <MarketplaceBrowse params={await searchParams} view="auctions"/>;
}
