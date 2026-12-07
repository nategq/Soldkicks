import SignedInAccountLabel from '@/components/SignedInAccountLabel';
import {accountIdentity} from '@/lib/signed-in-account';
import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {admin,requireMarketplaceAccess,RequestError,viewer} from '@/lib/server';
import {liveSellerPilotConsentVersion,liveSellerPilotEntryAllowed,liveSellerPilotStripeContext,sellerPilotOwnsOfficialInventory} from '@/lib/soldkicks-live-seller-onboarding-pilot.mjs';
import SellerPilotForm from './seller-pilot-form';

export const dynamic='force-dynamic';
export const metadata:Metadata={title:'Private seller onboarding',robots:{index:false,follow:false}};

export default async function SellerPilotPage({searchParams}:PageProps<'/profile/stripe-seller-pilot'>){
  if(!liveSellerPilotStripeContext(process.env))notFound();
  const actor=await viewer();
  if(!actor||!liveSellerPilotEntryAllowed(process.env,actor))notFound();
  try{await requireMarketplaceAccess(actor.id,true);}
  catch(error){if(error instanceof RequestError)notFound();throw error;}
  const client=admin();
  const {data:profile,error}=await client.from('marketplace_profiles').select('id,stripe_account_id').eq('id',actor.id).maybeSingle();
  if(error)throw error;
  if(!profile||profile.stripe_account_id||await sellerPilotOwnsOfficialInventory(client,actor.id))notFound();
  return <>
    <div className="mx-auto mb-3 max-w-2xl"><SignedInAccountLabel account={accountIdentity(actor)}/></div>
    <SellerPilotForm consentVersion={liveSellerPilotConsentVersion} returnedFromStripe={(await searchParams).returned==='1'}/>
  </>;
}
