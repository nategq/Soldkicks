'use client';
import {useBroadcast} from '@/components/BroadcastContext';
import {useState} from 'react';
import {send} from '@/lib/market';
import {browserDb} from '@/lib/browser';
import {sellerCountryOptions} from '@/lib/seller-country';

export default function ProfileActions({
  mode,verified=false,sellerSandbox=false,buyerSandbox=false,cardSetupAvailable=true,linkedSeller=false,linkedCountry=null,previewCountry=null,stripeReturn,
}:{
  mode:'seller'|'settings';verified?:boolean;sellerSandbox?:boolean;buyerSandbox?:boolean;cardSetupAvailable?:boolean;linkedSeller?:boolean;
  linkedCountry?:string|null;previewCountry?:string|null;stripeReturn?:string;
}){
  const {session}=useBroadcast();
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [country,setCountry]=useState('US');
  const selectedCountry=(linkedSeller?linkedCountry:sellerSandbox?previewCountry:null)??country;
  const countryLabel=sellerCountryOptions.find(option=>option.code===selectedCountry)?.label??selectedCountry;
  const showCountryChoice=sellerSandbox&&!linkedSeller&&!previewCountry;
  const countryPreview=sellerSandbox&&!linkedSeller&&selectedCountry!=='US';
  async function act(action:'seller'|'card'|'logout'|'payouts'){
    setBusy(true);
    try {
      if (action==='logout'){
        if(session)throw new Error('End your camera session in Seller Studio before signing out.');
        const {error}=await browserDb().auth.signOut();
        if(error) throw error;
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Reload server-rendered navigation with the updated session.
        window.location.assign('/');
      } else window.location.assign((await send('stripe/onboard',{
        action,...(action==='seller'&&!linkedSeller?{country:selectedCountry}:{}),
      })).url);
    } catch(error){setNote((error as Error).message);}
    finally {setBusy(false);}
  }
  return <div className="space-y-3">{mode==='seller'&&!verified&&<section className="panel space-y-2" aria-labelledby="become-a-seller">
    <h2 id="become-a-seller">Become a Seller</h2>
    <p className="muted">Continue securely with Stripe to set up your seller account.</p>
    {stripeReturn==='resume'&&<p role="status" className="text-sm">That Stripe link is no longer usable. Continue Stripe setup below for a fresh link.</p>}
    {stripeReturn==='returned'&&<p role="status" className="text-sm">You’re back from Stripe. Seller verification is not complete yet. Continue setup or check the inbox for the email you used with Stripe.</p>}
    <details className="muted text-sm">
      <summary>Stripe email and security help</summary>
      <p>Stripe seller setup is separate from SoldKicks sign-in. Check the inbox for the email you use with Stripe. If Stripe asks for a code from your authenticator app, enter it only on Stripe’s page. Never send your code to SoldKicks or anyone else.</p>
    </details>
    {showCountryChoice?<label className="max-w-sm">Business country
      <select value={country} onChange={event=>setCountry(event.target.value)} disabled={busy}>
        {sellerCountryOptions.map(option=><option key={option.code} value={option.code}>
          {option.label}{option.code==='US'?'':' (Preview only)'}
        </option>)}
      </select>
    </label>:<p>Business country: <strong>{linkedSeller&&!linkedCountry?'Set on your linked Stripe account':countryLabel}</strong>
      {(linkedSeller||previewCountry)&&<span className="muted"> · Country is locked after linking.</span>}
    </p>}
    {sellerSandbox&&<p className="muted text-sm">This uses the Stripe sandbox. Use test details only. Countries outside the United States are available for onboarding Preview only; finishing setup does not enable selling, live charges or payouts.</p>}
    <button type="button" disabled={busy} className="primary" onClick={()=>act('seller')}>
      {countryPreview?'Continue to Stripe Preview':linkedSeller?'Continue Stripe setup':'Become a Seller'}
    </button>
  </section>}
  <div className="flex flex-wrap gap-2">
    {mode==='settings'&&<>
      {cardSetupAvailable&&<button type="button" disabled={busy} onClick={()=>act('card')}>{buyerSandbox?'Save a test card for Preview bidding':'Save a card'}</button>}
      <button type="button" disabled={busy} onClick={()=>act('logout')}>Sign out</button>
    </>}
    {mode==='seller'&&verified&&<button type="button" disabled={busy} onClick={()=>act('payouts')}>Manage Payouts</button>}
  </div>{note&&<p role="status">{note}</p>}</div>;
}

export function OrderPayment({listingId,label}:{listingId:string;label:string}){
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  async function pay(){
    setBusy(true);
    try{window.location.assign((await send('checkout',{listingId})).url);}
    catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  async function saveCard(){
    setBusy(true);
    try{window.location.assign((await send('stripe/onboard',{action:'card'})).url);}
    catch(error){setNote((error as Error).message);setBusy(false);}
  }
  return <div className="mt-2"><button className="primary" disabled={busy} onClick={pay}>{label}</button>{note&&<p role="status">{note}</p>}
    {note==='Add a verified card to check out'&&<button disabled={busy} onClick={()=>void saveCard()}>Add card securely</button>}</div>;
}
