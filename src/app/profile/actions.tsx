'use client';
import {useBroadcast} from '@/components/BroadcastContext';
import {useState} from 'react';
import {send} from '@/lib/market';
import {browserDb} from '@/lib/browser';

export default function ProfileActions({mode,verified=false}:{mode:'seller'|'settings';verified?:boolean}){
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
  return <div className="space-y-3">{mode==='seller'&&!verified&&<section className="panel space-y-2" aria-labelledby="become-a-seller">
    <h2 id="become-a-seller">Become a Seller</h2>
    <p className="muted">Ready to list sneakers or host a live auction? Get set up securely with Stripe.</p>
    <button type="button" disabled={busy} className="primary" onClick={()=>act('seller')}>Become a Seller</button>
  </section>}
  <div className="flex flex-wrap gap-2">
    {mode==='settings'&&<>
      <button type="button" disabled={busy} onClick={()=>act('card')}>Save a card for live bidding or checkout</button>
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
