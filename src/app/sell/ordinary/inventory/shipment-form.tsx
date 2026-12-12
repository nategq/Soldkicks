'use client';
import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';
import {shipmentCarriers} from '@/lib/ordinary-shipment-submission';

export default function ShipmentForm({orderId}:{orderId:string}){
  const router=useRouter();
  const [busy,setBusy]=useState(false);
  const [submitted,setSubmitted]=useState(false);
  const [error,setError]=useState('');
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||submitted)return;
    const fields=new FormData(event.currentTarget);
    setBusy(true);setError('');
    try{
      const response=await fetch('/api/ordinary-buy-now/submit-tracking',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({orderId,carrier:fields.get('carrier'),trackingNumber:fields.get('trackingNumber')}),
      });
      if(response.status!==204){
        setError(response.status===409?'Tracking has already been submitted or this order is not eligible. Refresh to check.':
          response.status===400?'Check the carrier and tracking number.':'Could not submit tracking. Try again shortly.');
        return;
      }
      setSubmitted(true);router.refresh();
    }catch{setError('Could not submit tracking. Check your connection and try again.');}
    finally{setBusy(false);}
  }
  if(submitted)return <p role="status">Tracking submitted for verification. Pickup is not yet confirmed.</p>;
  return <form className="space-y-2" onSubmit={submit}>
    <label className="block">Carrier <select required name="carrier" defaultValue="">
      <option value="" disabled>Select carrier</option>
      {shipmentCarriers.map(carrier=><option key={carrier}>{carrier}</option>)}
    </select></label>
    <label className="block">Tracking number <input name="trackingNumber" required minLength={4} maxLength={80}
      pattern="[A-Za-z0-9]+" autoComplete="off"/></label>
    {error&&<p role="alert">{error}</p>}
    <button disabled={busy}>{busy?'Submitting…':'Submit tracking for verification'}</button>
  </form>;
}
