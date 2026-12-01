import {notFound} from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import {z} from 'zod';
import {configured,db,viewer} from '@/lib/server';
import {dollars,listingFields,listingSize,type Listing} from '@/lib/market';
import FeaturedSneaker from './FeaturedSneaker';

export default async function SellerStorefront({params,searchParams}:{
  params:Promise<{id:string}>;
  searchParams:Promise<{listing?:string}>;
}){
  const {id}=await params;
  if(!configured()||!z.uuid().safeParse(id).success) notFound();
  const selected=(await searchParams).listing;
  const client=await db();
  const [seller,summary,user]=await Promise.all([
    client.from('marketplace_profiles').select('username,bio').eq('id',id).maybeSingle(),
    client.rpc('seller_rating_summary',{p_seller:id}).single<{rating:number|null;review_count:number}>(),
    viewer(),
  ]);
  if(seller.error||summary.error) throw seller.error||summary.error;
  if(!seller.data) notFound();

  const items:Listing[]=[];
  type StoreListing=Listing & {room:{status:string;pinned_listing_id:string|null}|null};
  const now=new Date().toISOString();
  const pageSize=100;
  for(let offset=0;;offset+=pageSize){
    const {data,error}=await client.from('sneaker_listings').select(listingFields+', room:live_streams!sneaker_listings_stream_id_fkey(status,pinned_listing_id)')
      .eq('seller_id',id).eq('status','active').or('ends_at.is.null,ends_at.gt.'+now)
      .order('created_at',{ascending:false}).order('id').range(offset,offset+pageSize-1);
    if(error) throw error;
    const available=(data as unknown as StoreListing[]).filter(item=>item.listing_type!=='live_auction'||
      (item.room?.status==='live'&&item.room.pinned_listing_id===item.id));
    items.push(...available);
    if(data.length<pageSize) break;
  }
  let highlighted=items.find(item=>item.id===selected);
  if(!highlighted&&user&&selected&&z.uuid().safeParse(selected).success){
    const {data,error}=await client.from('sneaker_listings').select(listingFields)
      .eq('seller_id',id).eq('id',selected).eq('status','active').eq('high_bidder_id',user.id)
      .lte('ends_at',now).maybeSingle();
    if(error) throw error;
    highlighted=(data as unknown as Listing|null)??undefined;
  }
  const others=items.filter(item=>item.id!==highlighted?.id);
  const reviews=summary.data?.review_count??0;
  return <main className="space-y-6">
    <header className="panel space-y-2">
      <h1 className="wrap-break-word">@{seller.data.username}</h1>
      <Link href={'/members/'+encodeURIComponent(seller.data.username)} className="inline-block underline">
        {reviews>0?`${summary.data?.rating} / 5 · ${reviews} ${reviews===1?'review':'reviews'}`:'No buyer reviews yet'}
      </Link>
      {seller.data.bio&&<p className="wrap-break-word whitespace-pre-wrap">{seller.data.bio}</p>}
    </header>
    {highlighted&&<section className="mx-auto max-w-2xl space-y-3" aria-label="Featured sneaker">
      <FeaturedSneaker item={highlighted} userId={user?.id??null}/>
    </section>}
    {selected&&!highlighted&&<p role="status">This sneaker is no longer available.</p>}
    <section className="space-y-3">
      <h2>{highlighted?'More From This Seller':'Sneakers for Sale'}</h2>
      {others.length===0&&<p className="muted">No {highlighted?'other ':''}sneakers for sale right now.</p>}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {others.map(item=><li key={item.id}>
          <Link href={'?listing='+encodeURIComponent(item.id)} className="block space-y-1">
            {item.photo_urls[0]&&<Image unoptimized width={320} height={320} src={item.photo_urls[0]}
              alt={item.brand+' '+item.model_name} className="aspect-square w-full rounded-xl object-cover"/>}
            <p>{listingSize(item)}</p>
            <p className="font-bold">{dollars(item.high_bid_cents??item.price_cents)}</p>
          </Link>
        </li>)}
      </ul>
    </section>
  </main>;
}
