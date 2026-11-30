import {saveUsername} from './username';
import Link from 'next/link';
import {db,viewer} from '@/lib/server';
import {dollars} from '@/lib/market';
import {redirect} from 'next/navigation';
import ProfileActions,{OrderPayment} from './actions';

export default async function Profile({searchParams}:{searchParams:Promise<{username?:string}>}){
  const result=(await searchParams).username;
  const user=await viewer();
  if(!user) redirect('/login');
  const client=await db();
  const [{data:orders,error},{data:wins,error:winError}]=await Promise.all([
    client.from('orders').select('id,listing_id,buyer_id,status,amount_cents').order('created_at',{ascending:false}),
    client.from('sneaker_listings').select('id,model_name,high_bid_cents').eq('high_bidder_id',user.id)
      .eq('status','active').lte('ends_at',new Date().toISOString()).order('ends_at',{ascending:false}),
  ]);
  const {data: profile, error: profileError} = await client.rpc('my_marketplace_profile').single<{
    username: string;
    has_payment_method: boolean;
    seller_verified: boolean;
  }>();
  const {data:reviewer}=await client.from('refund_reviewers').select('user_id').eq('user_id',user.id).maybeSingle();
  const pendingIds=new Set(orders?.filter(order=>order.status==='pending').map(order=>order.listing_id));
  const unpaid=wins?.filter(item=>!pendingIds.has(item.id));
  return <section className="space-y-5"><h1>Profile</h1><div className="panel space-y-3">
    {profileError || !profile ? <p role="alert">Your profile is temporarily unavailable.</p> : <>
    <h2 className="break-all">@{profile.username}</h2>
    <details open={Boolean(result)}><summary className="cursor-pointer underline">Change username</summary>
      <form action={saveUsername} className="mt-3 grid max-w-md gap-2">
        <label>Public username<input name="username" required minLength={3} maxLength={24} pattern="[A-Za-z0-9_]{3,24}" autoCapitalize="none" spellCheck={false} aria-describedby="username-help"/></label>
        <p id="username-help" className="muted text-sm">Use 3–24 letters, numbers, or underscores.</p>
        <button>Save username</button>
        {result&&<p role="status">{result==='saved'?'Username saved.':result==='taken'?'That username is already taken. Try another.':result==='invalid'?'Use 3–24 letters, numbers, or underscores.':'Could not save your username. Please try again.'}</p>}
      </form>
    </details>
    <p>Card {profile.has_payment_method?'saved':'required for bidding'} · Seller {profile.seller_verified?'verified':'verification required'}</p></>}
    <ProfileActions/>{reviewer&&<Link href="/refund-review" className="button">Review refund requests</Link>}
  </div>
  {(winError||!!unpaid?.length)&&<div className="panel"><h2>Winning bids</h2>
    {winError&&<p role="alert">Winning bids are temporarily unavailable.</p>}
    <ul>{unpaid?.map(item=><li key={item.id} className="py-3">
      {item.model_name} · {dollars(item.high_bid_cents)}<OrderPayment listingId={item.id} label="Pay winning bid"/>
    </li>)}</ul>
  </div>}
  <div className="panel"><h2>Orders</h2>
    {error&&<p role="alert">Orders are temporarily unavailable.</p>}
    {!error&&!orders?.length&&<p className="muted">No orders yet.</p>}
    <ul className="divide-y divide-zinc-800">{orders?.map(order=><li className="py-3" key={order.id}>
      {order.buyer_id===user.id?'Purchase':'Sale'} · {dollars(order.amount_cents)} · {order.status} · {order.id.slice(0,8)}
      {order.status==='paid'&&<Link className="button ml-2" href={'/orders/'+order.id}>Messages &amp; order help</Link>}
      {order.buyer_id===user.id&&order.status==='pending'&&<OrderPayment listingId={order.listing_id} label="Resume checkout"/>}
    </li>)}</ul>
  </div></section>;
}
