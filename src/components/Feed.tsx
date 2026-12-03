'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {browserDb} from '@/lib/browser';
import {dollars,listingFields,listingSize,type Listing} from '@/lib/market';
import ListingCard,{useClock} from './ListingCard';

export default function Feed({initial,userId,enabled,view='home',selected=null}:{initial:Listing[];userId:string|null;enabled:boolean;view?:'home'|'shop'|'auctions';selected?:string|null}){
  const [listings,setListings]=useState(initial);
  const [filter,setFilter]=useState(view==='auctions'?'timed_auction':'all');
  const [query,setQuery]=useState('');
  const [sellerLimit,setSellerLimit]=useState(20);
  const now=useClock();
  useEffect(()=>{
    if(!enabled) return;
    const client=browserDb();
    let active=true;
    async function refresh(){
      const itemsQuery=client.from('sneaker_listings').select(listingFields).eq('status','active');
      if(view==='home')itemsQuery.eq('listing_type','buy_now');
      if(view==='shop')itemsQuery.in('listing_type',['buy_now','timed_auction']);
      if(view==='auctions')itemsQuery.eq('listing_type','timed_auction');
      if(view==='home'){
        const all:Listing[]=[];
        for(let offset=0;;offset+=100){
          const {data,error}=await client.from('sneaker_listings').select(listingFields).eq('status','active').eq('listing_type','buy_now').order('created_at',{ascending:false}).order('id').range(offset,offset+99);
          if(error||!active)return;
          all.push(...(data as unknown as Listing[]));
          if(data.length<100)break;
        }
        if(active)setListings(all);
      }else{
        const {data}=await itemsQuery.order('created_at',{ascending:false}).limit(100);
        if(active&&data)setListings(data as unknown as Listing[]);
      }
    }
    const channel=client.channel('market-feed')
      .on('postgres_changes',{event:'*',schema:'public',table:'sneaker_listings'},refresh)
      .subscribe(status=>{if(status==='SUBSCRIBED') void refresh();});
    const poll=setInterval(refresh,15000);
    return ()=>{active=false;clearInterval(poll);void client.removeChannel(channel);};
  },[enabled,view]);
  const matching=listings.filter(item=>item.listing_type!=='live_auction'&&(!selected||item.id===selected)&&(filter==='all'||item.listing_type===filter)&&
    (item.ends_at===null || now===null || Date.parse(item.ends_at)>now || (userId!==null && userId===item.high_bidder_id))&&
    (item.brand+' '+item.model_name+' '+item.style_code_sku+' '+item.condition).toLowerCase().includes(query.trim().toLowerCase()));
  const seen=new Set<string>();
  const featured=matching.filter(item=>{
    if(item.listing_type!=='buy_now'||seen.has(item.seller_id))return false;
    seen.add(item.seller_id);
    return true;
  });
  return <section id="sneaker-feed" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4"><h2>{view==='home'?'Fresh on the Marketplace':view==='auctions'?'Auctions':'Sneaker Marketplace'}</h2>{view==='home'&&<Link href="/marketplace" className="text-emerald-400 text-sm">Shop all →</Link>}
        {selected&&<Link href="/marketplace" className="underline">Browse all sneakers</Link>}{view!=='home'&&<label className="w-full sm:w-72">Search sneakers<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Brand, model, or SKU"/></label>}
      </div>
      {view==='shop'&&<div className="flex flex-wrap gap-2">{[['all','All'],['buy_now','Buy Now'],['timed_auction','Timed Auctions']].map(([key,label])=>
        <button key={key} className={filter===key?'primary':''} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label}</button>)}</div>}
      {matching.length===0?<p className="panel muted">No sneakers match this view.</p>:view==='home'?<div className="grid grid-cols-3 gap-2 sm:gap-4">{featured.slice(0,sellerLimit).map(item=><Link key={item.id} href={'/sellers/'+item.seller_id} className="min-w-0 space-y-1">{item.photo_urls[0]?<Image unoptimized width={320} height={320} src={item.photo_urls[0]} alt={item.model_name} className="aspect-square w-full rounded-xl object-cover" loading="lazy"/>:<div className="aspect-square rounded-xl bg-zinc-800"/>}<p className="font-semibold truncate">@{item.seller?.username??"Seller"}</p><p className="text-xs truncate">{item.brand} {item.model_name}</p><p className="muted text-xs">{listingSize(item)}</p><p className="font-black tabular-nums">{dollars(item.high_bid_cents??item.price_cents)}</p></Link>)}</div>:<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {matching.map(item=><ListingCard key={item.id} item={item} userId={userId} now={now}/>)}
      </div>}
      {view==='home'&&featured.length>sellerLimit&&<button onClick={()=>setSellerLimit(n=>n+20)}>Load More Sellers</button>}
    </section>;
}
