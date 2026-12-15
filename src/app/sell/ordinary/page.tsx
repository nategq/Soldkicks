import Link from 'next/link';
import {notFound,redirect} from 'next/navigation';
import {viewer} from '@/lib/server';
import {ordinaryConfig} from '@/lib/ordinary-buy-now-runtime';
import OrdinarySellerForm from './seller-form';
import {ordinarySellerSignIn} from '@/lib/ordinary-seller-signin';

export const dynamic='force-dynamic';
export const metadata={title:'Buy Now seller setup'};
export default async function OrdinarySellerSetup({searchParams}:{searchParams:Promise<{returned?:string;expired?:string}>}){
  let config:ReturnType<typeof ordinaryConfig>;
  try{config=ordinaryConfig();}catch{notFound();}
  const user=await viewer();
  if(!user)redirect(ordinarySellerSignIn);
  if(user.is_anonymous!==false||!user.email_confirmed_at)return (
    <section className="panel mx-auto max-w-xl space-y-4">
      <h1>Buy Now seller setup</h1>
      <p>Verify your SoldKicks email before setting up your seller account.</p>
      <Link className="button min-h-11" href="/profile">Back to profile</Link>
    </section>
  );
  const query=await searchParams;
  return <section className="panel mx-auto max-w-xl space-y-4">
    <h1>Buy Now seller setup</h1>
    <p>Set up your U.S. Stripe Express account to sell at a fixed price. This does not enable bidding or Live Room Auctions.</p>
    {config.onboardingOnly&&<p className="font-medium">Seller onboarding is open. Listings and buyer checkout are not open yet.</p>}
    {!config.livemode&&<p className="font-medium">Sandbox only. Use test details. No real money moves.</p>}
    <OrdinarySellerForm onboardingOnly={config.onboardingOnly} returned={query.returned==='1'} expired={query.expired==='1'}/>
    <div className="flex flex-wrap gap-2">{!config.onboardingOnly&&<Link className="button min-h-11" href="/sell/ordinary/inventory">My Buy Now listings</Link>}
      <Link className="button min-h-11" href="/profile">Back to profile</Link></div>
  </section>;
}
