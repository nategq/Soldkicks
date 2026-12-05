'use client';

import {useId,useRef,useState,type FormEvent} from 'react';

const fieldClass='!mt-1 !block !w-full !rounded-lg !border !border-blue-300/40 !bg-[#081c31] !px-3 !py-2 !text-base !text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F58426]';

export default function DropWatchEmailFollow({releaseId,enabled,timed}:{releaseId:string;enabled:boolean;timed:boolean}){
  const id=useId();
  const inFlight=useRef(false);
  const [state,setState]=useState<'idle'|'pending'|'success'|'error'>('idle');
  const [error,setError]=useState('');

  async function subscribe(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!enabled||inFlight.current||state==='success')return;
    const data=new FormData(event.currentTarget);
    const email=String(data.get('email')??'').trim();
    const zip=String(data.get('zip')??'').trim();
    if(!email||(zip&&!/^\d{5}$/.test(zip))||data.get('consent')!=='on'){
      setError('Enter a valid email, an optional 5-digit US ZIP code, and check the consent box.');
      setState('error');
      return;
    }

    inFlight.current=true;
    setState('pending');
    try{
      const response=await fetch('/api/dropwatch/email-follow',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({releaseId,email,zip:zip||undefined,consent:true}),
      });
      if(!response.ok){
        setError(response.status===429
          ?'Too many requests. Wait a few minutes before trying again.'
          :'We couldn’t request the alert right now. Please try again.');
        setState('error');
        return;
      }
      setState('success');
    }catch{
      setError('We couldn’t request the alert right now. Please try again.');
      setState('error');
    }finally{
      inFlight.current=false;
    }
  }

  return <details className="rounded-xl border border-blue-300/35 bg-[#0b233b] p-4 text-blue-100">
    <summary className="cursor-pointer rounded-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#F58426]">Follow Release</summary>
    {!enabled
      ?<p className="mt-3 text-sm">Email sign-up is unavailable on this version. You can still browse the calendar.</p>
      :state==='success'
      ?<p role="status" className="mt-3 text-sm">If confirmation is needed, check your inbox for a SoldKicks email and confirm to get alerts for this release.</p>
      :<form onSubmit={subscribe} className="mt-3 space-y-3">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <label htmlFor={id+'-email'} className="text-sm font-semibold">Email address
            <input id={id+'-email'} name="email" type="email" autoComplete="email" maxLength={254} required className={fieldClass}/>
          </label>
          <label htmlFor={id+'-zip'} className="text-sm font-semibold">US ZIP code <span className="font-normal">(optional)</span>
            <input id={id+'-zip'} name="zip" type="text" autoComplete="postal-code" inputMode="numeric" pattern="[0-9]{5}" maxLength={5} aria-describedby={id+'-zip-note'} className={fieldClass}/>
          </label>
        </div>
        <p id={id+'-zip-note'} className="text-xs text-blue-100">Your ZIP is saved privately and used only for store finder links.</p>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="consent" required className="!mt-0.5 !size-4 !shrink-0 accent-[#F58426]"/>
          <span>Send me a confirmation email and {timed?'up to two reminders for this release: one on drop day and one an hour before launch':'a drop-day reminder for this release'}. I can unsubscribe anytime.</span>
        </label>
        <button type="submit" disabled={state==='pending'} className="rounded-lg bg-[#006BB6] px-4 py-2 text-sm font-semibold text-white hover:bg-[#005b9d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F58426] disabled:opacity-60">
          {state==='pending'?'Requesting alert…':'Email me about this drop'}
        </button>
        {state==='error'?<p role="alert" className="text-sm text-orange-200">{error}</p>:null}
      </form>}
  </details>;
}
