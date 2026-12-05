'use client';

import {useState,type FormEvent} from 'react';

export default function SuggestFootwear(){
 const [busy,setBusy]=useState(false);
 const [status,setStatus]=useState('');
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy)return;
  const form=event.currentTarget;
  const data=new FormData(form);
  const code=String(data.get('code')??'').trim().replace(/\s+/g,'');
  setBusy(true);
  setStatus('');
  try{
   const response=await fetch('/api/footwear-library/suggestions',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({brand:data.get('brand'),model:data.get('model'),...(code?{styleCode:code}:{})})});
   if(!response.ok){const result=await response.json().catch(()=>null);throw new Error(result?.error??'Could not send the suggestion. Please try again.');}
   form.reset();
   setStatus('Thanks. Your suggestion is queued for verification.');
  }catch(error){setStatus(error instanceof Error?error.message:'Could not send the suggestion.');}
  finally{setBusy(false);}
 }
 return <form className="panel grid gap-3" onSubmit={submit}>
  <label>Brand<input name="brand" autoComplete="off" maxLength={64} required/></label>
  <label>Model<input name="model" autoComplete="off" maxLength={100} required/></label>
  <label>SKU or style code (optional)<input name="code" autoComplete="off" maxLength={40}/></label>
  <p className="muted text-sm">Send product information only. No photos, payment details or account info.</p>
  <button className="primary min-h-11 justify-self-start" type="submit" disabled={busy}>{busy?'Submitting…':'Submit for review'}</button>
  {status&&<p role="status">{status}</p>}
 </form>;
}
