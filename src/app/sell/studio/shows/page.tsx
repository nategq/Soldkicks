import Link from 'next/link';
import {redirect} from 'next/navigation';
import {approvedMultiSellerCanHost} from '@/lib/soldkicks-multi-seller-auction-live-browser-runtime';
import {account,admin,viewer} from '@/lib/server';
import type {HostShow} from '@/lib/scheduled-live-shows';
import ShowManager from './ShowManager';

export const metadata={title:'Schedule Live Shows · Seller Studio',robots:{index:false,follow:false}};
export const dynamic='force-dynamic';

export default async function SellerShows(){
  const user=await viewer();
  if(!user)redirect('/login');
  const profile=await account();
  const eligible=Boolean(user.email_confirmed_at&&user.is_anonymous===false&&profile.id===user.id&&
    (profile.seller_verified||await approvedMultiSellerCanHost(user)));
  const result=eligible?await admin().rpc('soldkicks_host_scheduled_shows',{p_actor:user.id}).abortSignal(AbortSignal.timeout(3000)):null;
  return <section className="space-y-4">
    <Link className="button" href="/sell/studio">Back to Seller Studio</Link>
    <h1>Schedule live shows</h1>
    {!eligible?<p>Complete seller verification before scheduling a show.</p>:result?.error?<p>Show scheduling is currently unavailable.</p>:
      <ShowManager shows={(result?.data??[]) as HostShow[]}/>}
  </section>;
}
