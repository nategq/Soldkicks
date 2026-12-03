import {notFound} from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import {z} from 'zod';
import {configured,db,viewer} from '@/lib/server';
import {dollars,listingFields,listingSize,type Listing} from '@/lib/market';
import {loadSellerLiveRoom} from '@/lib/live-feed';
import FeaturedSneaker from './FeaturedSneaker';
import StorefrontLive from './StorefrontLive';
import StorefrontSellerActions,{RemoveStorefrontListing} from './StorefrontSellerActions';

export default async function SellerStorefront({params,searchParams}:{
  params:Promise<{id:string}>;
  searchParams:Promise<{listing?:string;page?:string}>;
}){
  const {id}=await params;
  if(!configured()||!z.uuid().safeParse(id).success) notFound();
  const {listing:selected,page:pageParam}=await searchParams;
  const client=await db();
  const [seller,summary,user,room]=await Promise.all([
    client.from('marketplace_profiles').select('username,bio').eq('id',id).maybeSingle(),
    client.rpc('seller_rating_summary',{p_seller:id}).single<{rating:number|null;review_count:number}>(),
    viewer(),
    loadSellerLiveRoom(client,id).catch(()=>null),
  ]);
  if(seller.error||summary.error) throw seller.error||summary.error;
  if(!seller.data) notFound();

  const now=new Date().toISOString();
  const ownsStore=user?.id===id;
  const page=Math.min(1000000,Math.max(1,Number.parseInt(pageParam??'',10)||1));
  const pageSize=24;
  const inventory=()=>client.from('sneaker_listings').select(listingFields)
    .eq('seller_id',id).eq('is_official',false).eq('status','active').in('listing_type',['buy_now','timed_auction']);
  const visible='ends_at.is.null,ends_at.gt.'+now;
  const validId=z.uuid().safeParse(selected);
  const browse=inventory().or(visible).order('created_at',{ascending:false}).order('id',{ascending:false});
  if(validId.success) browse.neq('id',validId.data);
  const [results,featured,ownerProfile]=await Promise.all([
    browse.range((page-1)*pageSize,page*pageSize),
    validId.success?inventory().eq('id',validId.data).or(visible+(user?',high_bidder_id.eq.'+user.id:'')).maybeSingle():null,
    ownsStore?client.rpc('my_marketplace_profile').maybeSingle<{seller_verified:boolean}>():null,
  ]);
  if(results.error||featured?.error) throw results.error||featured?.error;
  const items=results.data as unknown as Listing[];
  const highlighted=featured?.data as unknown as Listing|undefined;
  const others=items.slice(0,pageSize);
  const pageLink=(next:number)=>{
    const query=new URLSearchParams();
    if(validId.success) query.set('listing',validId.data);
    if(next>1) query.set('page',String(next));
    return '/sellers/'+id+(query.size?'?'+query:'');
  };
  const reviews=summary.data?.review_count??0;
  return <div className="space-y-6">
    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <header className="panel min-w-0 space-y-2 overflow-hidden">
        <div className="relative flex min-h-32 items-center justify-center overflow-hidden rounded-xl border-b-4 border-[#F58426] bg-[#006BB6] p-5">
          <Image src="/sold-kicks-mark.webp" alt="SoldKicks" width={220} height={110} className="h-auto max-h-28 w-auto object-contain" priority/>
        </div>
        <h1 className="wrap-break-word">@{seller.data.username}</h1>
        <Link href={'/members/'+encodeURIComponent(seller.data.username)} className="inline-block underline">
          {reviews>0?`${summary.data?.rating} / 5 · ${reviews} ${reviews===1?'review':'reviews'}`:'No buyer reviews yet'}
        </Link>
        {seller.data.bio&&<p className="wrap-break-word whitespace-pre-wrap">{seller.data.bio}</p>}
      </header>
      <StorefrontLive key={id} sellerId={id} initial={room}/>
    </div>
    {ownsStore&&<StorefrontSellerActions sellerId={id} verified={ownerProfile?.data?.seller_verified===true} live={Boolean(room)}/>}
    {highlighted&&<section className="mx-auto max-w-2xl space-y-3" aria-label="Featured sneaker">
      <FeaturedSneaker item={highlighted} userId={user?.id??null}/>
      {ownsStore&&<RemoveStorefrontListing key={highlighted.id} id={highlighted.id} name={highlighted.brand+' '+highlighted.model_name} returnTo={'/sellers/'+id}/>}
    </section>}
    {selected&&!highlighted&&<p role="status">This sneaker is no longer available.</p>}
    <section className="relative isolate overflow-hidden rounded-xl border border-[#006BB6]/40 p-3 space-y-3 sm:p-5">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 flex items-center justify-center opacity-10"><Image src="/sold-kicks-mark.webp" alt="" width={640} height={320} className="h-auto w-full max-w-xl object-contain"/></div>
      <h2>{highlighted?'More From This Seller':'Sneakers for Sale'}</h2>
      {others.length===0&&<p className="muted">No {highlighted?'other ':''}sneakers for sale right now.</p>}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {others.map(item=><li key={item.id}>
          <Link href={'?listing='+encodeURIComponent(item.id)} className="block space-y-1 rounded-xl bg-zinc-950/90 p-2 ring-1 ring-[#006BB6]/40">
            {item.photo_urls[0]&&<Image unoptimized width={320} height={320} src={item.photo_urls[0]}
              alt={item.brand+' '+item.model_name} className="aspect-square w-full rounded-xl object-contain"/>}
            <p className="font-semibold wrap-break-word">{item.brand} {item.model_name}</p>
            <p>{listingSize(item)}</p>
            <p className="font-bold text-[#F58426]">{dollars(item.high_bid_cents??item.price_cents)}</p>
          </Link>
          {ownsStore&&<RemoveStorefrontListing id={item.id} name={item.brand+' '+item.model_name}/>}
        </li>)}
      </ul>
      {(page>1||items.length>pageSize)&&<nav aria-label="Storefront pages" className="flex flex-wrap gap-3">
        {page>1&&<Link className="button" href={pageLink(page-1)}>Previous page</Link>}
        {items.length>pageSize&&<Link className="button" href={pageLink(page+1)}>Next page</Link>}
      </nav>}
    </section>
  </div>;
}
