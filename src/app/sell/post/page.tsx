import Link from 'next/link';
import {redirect} from 'next/navigation';
import {syncSeller,viewer} from '@/lib/server';
import ListingForm from './form';

export default async function Post(){
  if(!await viewer()) redirect('/login');
  const seller=await syncSeller();
  return <section className="mx-auto max-w-2xl space-y-5"><h1>Post Sneakers</h1>
    {seller.seller_verified?<ListingForm sellerId={seller.id}/>:<p className="panel">Complete <Link className="underline" href="/profile">seller verification</Link> to list sneakers.</p>}
  </section>;
}
