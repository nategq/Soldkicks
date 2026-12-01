import Purchases from './Purchases';
import UsernameField from './UsernameField';
import BioForm from './BioForm';
import PostedSneakers from './PostedSneakers';
import {loadInventory} from '@/lib/studio-inventory';
import {saveUsername} from './username';
import Link from 'next/link';
import {db,viewer,syncSeller} from '@/lib/server';
import {dollars} from '@/lib/market';
import {redirect} from 'next/navigation';
import ProfileActions,{OrderPayment} from './actions';

export default async function Profile({searchParams}:{searchParams:Promise<{username?:string;bio?:string;delivery?:string;seller?:string}>}){
  const {username:result,delivery,seller:sellerResult}=await searchParams;
  const user=await viewer();
  if(!user) redirect('/login');
  if(user.user_metadata?.username_required===true)return <section className="panel mx-auto max-w-md space-y-3"><h1>Choose your username</h1><p>Choose a unique public name to continue.</p><form action={saveUsername} className="grid gap-2"><UsernameField/><button className="primary">Save username &amp; continue</button>{result&&<p role="alert">{result==='taken'?'That username is already taken. Choose another.':result==='invalid'?'Use 3–24 letters, numbers, or underscores.':'Could not save your username. Please try again.'}</p>}</form></section>;
  const seller=await syncSeller();
  const client=await db();
  const [{data:orders,error},{data:wins,error:winError},inventory]=await Promise.all([
    client.from('orders').select('id,listing_id,seller_id,status,amount_cents,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo,shipping_carrier,tracking_number,seller:marketplace_profiles!orders_seller_id_fkey(username),refund_cases(status)').eq('buyer_id',user.id).order('created_at',{ascending:false}),
    client.from('sneaker_listings').select('id,model_name,high_bid_cents').eq('high_bidder_id',user.id)
      .eq('status','active').lte('ends_at',new Date().toISOString()).order('ends_at',{ascending:false}),
    loadInventory(client,user.id),
  ]);
  const {data: profile, error: profileError} = await client.rpc('my_marketplace_profile').single<{
    username: string;
    has_payment_method: boolean;
    seller_verified: boolean;
  }>();
  const {data:reviewer}=await client.from('refund_reviewers').select('user_id').eq('user_id',user.id).maybeSingle();
  const pendingIds=new Set(orders?.filter(order=>order.status==='pending').map(order=>order.listing_id));
  const unpaid=wins?.filter(item=>!pendingIds.has(item.id));
  return <section className="space-y-5"><div className="flex flex-wrap items-center justify-between gap-2"><h1>Profile</h1></div><div className="panel space-y-3">
    {profileError || !profile ? <p role="alert">Your profile is temporarily unavailable.</p> : <>
    <h2 className="break-all">@{profile.username}</h2>
    <details open={Boolean(result)}><summary className="cursor-pointer underline">Change username</summary>
      <form action={saveUsername} className="mt-3 grid max-w-md gap-2">
        <UsernameField/>
        <button>Save username</button>
        {result&&<p role="status">{result==='saved'?'Username saved.':result==='taken'?'That username is already taken. Try another.':result==='invalid'?'Use 3–24 letters, numbers, or underscores.':'Could not save your username. Please try again.'}</p>}
      </form>
    </details>
    <BioForm initial={seller.bio??''}/>
    <Link href={'/sellers/'+user.id} className="inline-block underline">View public storefront</Link>
    <p>Card {profile.has_payment_method?'saved':'required for bidding'} </p><p role="status">{seller.seller_verified?'Seller Verified / Stripe Onboarded':'Seller verification required'}</p></>}
    {seller.seller_verified?<Link href="/sell/post" className="button primary">+ Post Sneakers</Link>:sellerResult==='pending'&&<p role="status">Stripe is still reviewing your account. Refresh this page to check again.</p>}
    <Link href="/sell" className="button">Seller Dashboard</Link>
    <ProfileActions verified={seller.seller_verified}/>{reviewer&&<Link href="/refund-review" className="button">Review refund requests</Link>}
  </div>
  <PostedSneakers listings={inventory}/>
  {(winError||!!unpaid?.length)&&<div className="panel"><h2>Winning bids</h2>
    {winError&&<p role="alert">Winning bids are temporarily unavailable.</p>}
    <ul>{unpaid?.map(item=><li key={item.id} className="py-3">
      {item.model_name} · {dollars(item.high_bid_cents)}<OrderPayment listingId={item.id} label="Pay winning bid"/>
    </li>)}</ul>
  </div>}
  <Purchases orders={orders} unavailable={Boolean(error)} delivery={delivery}/>
  </section>;
}
