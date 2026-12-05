import Link from 'next/link';
import {db} from '@/lib/server';
import {storefrontHref} from '@/lib/storefront';
import FavoriteSellerButton from '@/components/FavoriteSellerButton';

type Shop={seller_id:string;username:string;store_name:string|null;view_count:number};
const shopName=(shop:Shop)=>shop.store_name||'@'+shop.username;

export default async function BuyerShops({favorites=false,page=1}:{favorites?:boolean;page?:number}){
  const client=await db();
  const {data,error}=await client.rpc('my_buyer_sellers',{p_favorites:favorites,p_offset:(page-1)*24});
  const allShops=(Array.isArray(data)?data:[]) as Shop[];
  const shops=allShops.slice(0,24);
  return <section className="panel min-w-0 space-y-3 border-[#006BB6]/35" aria-labelledby="buyer-shops-title">
    <h2 id="buyer-shops-title">{favorites?'Favorite Sellers':'Top 3 Most-Viewed Stores'}</h2>
    {error?<p role="alert">Your shops are temporarily unavailable.</p>:<>
      {shops.length===0?<p className="muted text-sm">{favorites?'Save a shop from its storefront to see it here.':'Stores you visit while signed in can appear here.'}</p>:<ol className="divide-y divide-zinc-800">
        {shops.map(shop=><li key={shop.seller_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <Link className="min-w-0 wrap-break-word underline" href={storefrontHref(shop.username)}>{shopName(shop)}</Link>
          {favorites?<FavoriteSellerButton key={shop.seller_id} sellerId={shop.seller_id} initial storeName={shopName(shop)}/>:<span className="muted text-xs">{shop.view_count} {shop.view_count===1?'visit':'visits'}</span>}
        </li>)}
      </ol>}
      {favorites?<div className="flex flex-wrap gap-3">
        {page>1&&<Link className="button min-h-11" href={'/profile?view=favorites&page='+(page-1)}>Previous</Link>}
        {allShops.length>24&&<Link className="button min-h-11" href={'/profile?view=favorites&page='+(page+1)}>Next</Link>}
      </div>:<Link className="underline text-sm" href="/profile?view=favorites">See Favorite Sellers</Link>}
    </>}
  </section>;
}
