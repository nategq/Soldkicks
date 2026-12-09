import {notFound} from 'next/navigation';
import {viewer} from '@/lib/server';
import {openSellerOnboardingActor,openSellerOnboardingScope} from '@/lib/soldkicks-open-seller-onboarding.mjs';
import OpenSellerSetup from './setup';

export const dynamic='force-dynamic';
export default async function OpenSellerOnboarding(){
  const scope=openSellerOnboardingScope();
  if(!scope)notFound();
  const user=await viewer();
  if(!user||!user.email_confirmed_at||user.is_anonymous||!openSellerOnboardingActor(scope,user.id))notFound();
  return <OpenSellerSetup email={user.email??null} live={scope.livemode}/>;
}
