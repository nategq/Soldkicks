import {redirect} from 'next/navigation';
import Link from 'next/link';
import {syncSeller,db,viewer} from '@/lib/server';
import Studio from './studio';

export const metadata={title:'Seller Studio'};

export default async function StudioPage(){
  if(!await viewer())redirect('/login');
  const seller=await syncSeller();
  if(!seller.seller_verified)return <section className="space-y-5"><h1>Seller Studio</h1><p className="panel">Complete <Link href="/profile" className="underline">seller verification</Link> to post sneakers and go live.</p></section>;
  const client=await db();
  const [items,room]=await Promise.all([
    client.from('sneaker_listings').select('id,brand,model_name,listing_type').eq('seller_id',seller.id).or('status.eq.queued,and(status.eq.active,listing_type.eq.buy_now)').order('created_at',{ascending:false}),
    client.from('live_streams').select('*').eq('seller_id',seller.id).neq('status','ended').maybeSingle(),
  ]);
  if(items.error||room.error)throw items.error||room.error;
  return <Studio inventory={items.data??[]} initial={room.data}/>;
}
