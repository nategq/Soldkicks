import {notFound} from 'next/navigation';
import {viewer} from '@/lib/server';
import {openSellerOnboardingScope} from '@/lib/soldkicks-open-seller-onboarding.mjs';
import OpenSellerSetup from './setup';
import {canShowOpenSellerSetup} from '@/lib/soldkicks-open-seller-onboarding-entry';

export const dynamic='force-dynamic';
export default async function OpenSellerOnboarding({searchParams}:{searchParams:Promise<{returned?:string}>}){
  const scope=openSellerOnboardingScope();
  if(!scope)notFound();
  const user=await viewer();
  if(!user||!await canShowOpenSellerSetup(user))notFound();
  const returned=(await searchParams).returned==='1';
  return <OpenSellerSetup email={user.email??null} live={scope.livemode} returned={returned}/>;
}
