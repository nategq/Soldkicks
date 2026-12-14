'use client';

import {useState,type FormEvent} from 'react';
import {send} from '@/lib/market';
import {ordinaryBetaShipTo,ordinaryBetaStates,ordinaryOregonPilotShipTo} from '@/lib/ordinary-beta-shipping';

export default function OrdinaryBetaShippingForm({listingId,oregonPilot,onCancel}:{listingId:string;oregonPilot:boolean;onCancel:()=>void}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function proceed(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const fields=new FormData(event.currentTarget);
    const shipTo=ordinaryBetaShipTo.safeParse({
      name:fields.get('name'),address:{line1:fields.get('line1'),line2:fields.get('line2'),
        city:fields.get('city'),state:fields.get('state'),postal_code:fields.get('postal_code'),country:'US'},
    });
    if(!shipTo.success){setError('Enter a valid U.S. shipping address and ZIP code. Shipping to New York is unavailable during beta.');return;}
    if(oregonPilot&&!ordinaryOregonPilotShipTo(shipTo.data)){setError('Use your verified Oregon shipping address.');return;}
    setError('');
    setBusy(true);
    try{
      const result=await send('ordinary-buy-now/checkout',{listingId,shipTo:shipTo.data});
      const redirect=new URL(result.url);
      if(redirect.origin!=='https://checkout.stripe.com'||redirect.username||redirect.password)
        throw new Error('Secure checkout is unavailable.');
      window.location.assign(redirect.href);
    }catch(error){setError(error instanceof Error?error.message:'Secure checkout is unavailable.');setBusy(false);}
  }
  return <form className="w-full space-y-3" onSubmit={proceed}>
    <h4>Shipping address</h4>
    <p className="muted text-sm">{oregonPilot?'Buy Now pilot: use your verified Oregon shipping address.':'U.S. beta: shipping to New York is not available. Confirm your address before continuing to Stripe payment.'}</p>
    <label className="block">Recipient name<input name="name" autoComplete="shipping name" maxLength={90} required/></label>
    <label className="block">Street address<input name="line1" autoComplete="shipping address-line1" maxLength={160} required/></label>
    <label className="block">Apartment or unit <span className="muted">(optional)</span><input name="line2" autoComplete="shipping address-line2" maxLength={160}/></label>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="block">City<input name="city" autoComplete="shipping address-level2" maxLength={100} required/></label>
      <label className="block">State<select name="state" autoComplete="shipping address-level1" defaultValue={oregonPilot?'OR':''} required>
        <option value="" disabled>Select state</option>
        {(oregonPilot?['OR']:ordinaryBetaStates).map(state=><option value={state} key={state}>{state}</option>)}
      </select></label>
      <label className="block">ZIP code<input name="postal_code" autoComplete="shipping postal-code" maxLength={10} required/></label>
    </div>
    {error&&<p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button className="primary" disabled={busy}>{busy?'Opening Stripe…':'Continue to payment'}</button>
      <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
    </div>
  </form>;
}
