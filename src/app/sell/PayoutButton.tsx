'use client';

import {useState} from 'react';
import {send} from '@/lib/market';

export default function PayoutButton(){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function open(){
    setBusy(true);
    setError('');
    try{
      const result=await send('stripe/onboard',{action:'payouts'});
      window.location.assign(result.url);
    }catch(problem){setError((problem as Error).message);setBusy(false);}
  }
  return <div>
    <button type="button" disabled={busy} onClick={()=>void open()}>Manage Payouts</button>
    {error&&<p role="alert">{error}</p>}
  </div>;
}
