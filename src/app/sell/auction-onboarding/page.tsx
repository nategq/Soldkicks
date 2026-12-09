import Link from 'next/link';
import {notFound,redirect} from 'next/navigation';
import {viewer} from '@/lib/server';
import {hasSoldKicksAdminAccess} from '@/lib/soldkicks-admin-access.mjs';
import {openSellerOnboardingScope} from '@/lib/soldkicks-open-seller-onboarding.mjs';
import OpenSellerSetup from './setup';
import {canShowOpenSellerSetup} from '@/lib/soldkicks-open-seller-onboarding-entry';

export const dynamic='force-dynamic';
export default async function OpenSellerOnboarding({searchParams}:{searchParams:Promise<{returned?:string}>}){
  const production=process.env.VERCEL_ENV==='production';
  const user=await viewer();
  if(production&&user?.is_anonymous===false&&hasSoldKicksAdminAccess(user))redirect('/sell/studio');

  const scope=openSellerOnboardingScope();
  if(production&&!user)redirect('/login');
  if(!scope||!user||!await canShowOpenSellerSetup(user)){
    if(!production)notFound();
    return <section className="panel mx-auto max-w-xl space-y-4">
      <h1>Seller onboarding</h1>
      <p>{user?.email_confirmed_at
        ?'Seller setup is currently unavailable for this account. Check your seller profile for your existing setup and account notices.'
        :'Verify your SoldKicks email to continue to seller setup.'}</p>
      <Link href="/profile?view=seller" className="button min-h-11">Open seller profile</Link>
    </section>;
  }
  const returned=(await searchParams).returned==='1';
  return <OpenSellerSetup email={user.email??null} live={scope.livemode} returned={returned}/>;
}
