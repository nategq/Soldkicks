'use client';
import {useBroadcast} from '@/components/BroadcastContext';
import {useState} from 'react';
import {send} from '@/lib/market';
import {browserDb} from '@/lib/browser';

export default function ProfileActions({verified}:{verified:boolean}){
  const {session}=useBroadcast();
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  async function act(action:'seller'|'card'|'logout'|'payouts'){
    setBusy(true);
    try {
      if (action==='logout'){
        if(session)throw new Error('End your camera session in Seller Studio before signing out.');
        const {error}=await browserDb().auth.signOut();
        if(error) throw error;
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Reload server-rendered navigation with the updated session.
        window.location.assign('/');
      } else window.location.assign((await send('stripe/onboard',{action})).url);
    } catch(error){setNote((error as Error).message);}
    finally {setBusy(false);}
  }
  return <div className="space-y-2"><div className="flex flex-wrap gap-2">
    <button disabled={busy} className="primary" onClick={()=>act('card')}>Save a card</button>
    <button disabled={busy} onClick={()=>act(verified?'payouts':'seller')}>{verified?'Manage Payouts':'Stripe seller onboarding'}</button>
    <button disabled={busy} onClick={()=>act('logout')}>Log out</button>
  </div><p role="status">{note}</p></div>;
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
  return <div className="mt-2"><button className="primary" disabled={busy} onClick={pay}>{label}</button>{note&&<p role="status">{note}</p>}</div>;
}
