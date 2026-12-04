import {z} from 'zod';
import {redirect} from 'next/navigation';
import Feed from './Feed';
import {configured,db,viewer} from '@/lib/server';
import {marketplaceItems,type MarketParams,type MarketQuery} from '@/lib/inventory-feed';
import {listingVariantStock} from '@/lib/listing-variant-stock';
import {storefrontHref} from '@/lib/storefront';

const stillAvailable=(end:string|null)=>!end||Date.parse(end)>Date.now();

export default async function MarketplaceBrowse({params,view}:{params:MarketParams;view:'shop'|'auctions'}){
  const enabled=configured();
  const user=await viewer();
  const selected=z.uuid().safeParse(params.listing);
  const query:MarketQuery={
    selected:selected.success?selected.data:null,
    page:selected.success?1:Math.min(1000000,Math.max(1,Number.parseInt(params.page??'',10)||1)),
    search:typeof params.q==='string'?params.q.trim().slice(0,100):'',
    type:view==='auctions'||params.type==='timed_auction'?'timed_auction':params.type==='buy_now'?'buy_now':'all',
    userId:user?.id??null,
  };
  const client=enabled?await db():null;
  let items=client?await marketplaceItems(client,query):[];
  if(client&&view==='shop'&&query.selected&&!items.length){
    const siblings=await listingVariantStock(query.selected,true).catch(()=>[]);
    if(siblings[0])items=await marketplaceItems(client,{...query,selected:siblings[0].listing_id});
  }
  if(view==='shop'&&query.selected){
    const item=items[0];
    if(item?.seller?.username&&item.is_official===false&&stillAvailable(item.ends_at)){
      redirect(storefrontHref(item.seller.username)+'?listing='+encodeURIComponent(item.id));
    }
  }
  return <Feed key={JSON.stringify(query)} initial={items} enabled={enabled} view={view} options={query}/>;
}
