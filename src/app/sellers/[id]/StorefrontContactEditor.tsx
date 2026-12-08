'use client';

import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';
import {saveStorefrontContact} from './storefront-contact-settings';
import type {StorefrontContactSettings,StorefrontContactSource} from '@/lib/storefront-contact';

export default function StorefrontContactEditor({contact,registered,provided}:StorefrontContactSettings){
  const router=useRouter();
  const [saved,setSaved]=useState(contact);
  const [source,setSource]=useState<StorefrontContactSource>(contact?.source??'business');
  const [business,setBusiness]=useState(contact?.source==='business'?contact.address:'');
  const [approved,setApproved]=useState(false);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const address=source==='registered'?registered:source==='soldkicks'?provided:business.trim();
  const savedCanDisplay=Boolean(saved?.visible&&(saved.source!=='soldkicks'||saved.address===provided));

  async function change(action:'publish'|'hide'|'remove'){
    if(busy||(action==='publish'&&(!approved||!address)))return;
    setBusy(true);
    setNote('');
    try{
      const result=await saveStorefrontContact(action==='publish'?{action,source,address,consent:true}:{action});
      if(result.error){setNote(result.error);return;}
      setSaved(result.contact??null);
      setApproved(false);
      if(action==='remove')setBusiness('');
      setNote(action==='publish'?'Public contact saved.':action==='hide'?'Public contact hidden.':'Public contact removed.');
      router.refresh();
    }catch{setNote('Could not save the contact setting. Try again.');}
    finally{setBusy(false);}
  }

  function publish(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    void change('publish');
  }

  return <section className="panel space-y-3" aria-labelledby="public-store-contact">
    <h2 id="public-store-contact">Public storefront contact</h2>
    <p className="muted text-sm">Optional and off by default. Showing an address makes it visible to anyone on your storefront, and visitors can copy it. It won’t appear in listings, chats or auctions.</p>
    <p className="break-all text-sm">{savedCanDisplay&&saved?<>Saved for public display: <strong>{saved.address}</strong></>:saved?.visible?'SoldKicks Mail is unavailable, so that contact is not shown publicly.':'No contact is set to display publicly.'}</p>
    <details className="rounded-xl border border-zinc-700 px-3">
      <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">Choose or edit public email</summary>
      <form onSubmit={publish} className="space-y-3 pb-3">
        <fieldset disabled={busy} className="space-y-3">
          <label>Address to share
            <select value={source} onChange={event=>{setSource(event.target.value as StorefrontContactSource);setApproved(false);}}>
              <option value="business">My separate business email</option>
              <option value="registered" disabled={!registered}>My verified sign-in email</option>
              <option value="soldkicks" disabled={!provided}>My active SoldKicks Mail address</option>
            </select>
          </label>
          {source==='business'?<label>Business email<input type="email" inputMode="email" autoComplete="off" required maxLength={254}
            value={business} onChange={event=>{setBusiness(event.target.value);setApproved(false);}}/></label>:
            <p className="break-all text-sm">{address??'This option isn’t available right now.'}</p>}
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 size-5 shrink-0" checked={approved} onChange={event=>setApproved(event.target.checked)} required/>
            <span>I control this exact address and want it visible on my public storefront.</span>
          </label>
          <button type="submit" className="primary min-h-11" disabled={!approved||!address}>Show email on storefront</button>
        </fieldset>
      </form>
    </details>
    {saved&&<div className="flex flex-wrap gap-2">
      {saved.visible&&<button type="button" className="button min-h-11" disabled={busy} onClick={()=>void change('hide')}>Hide public email</button>}
      <button type="button" className="button min-h-11" disabled={busy} onClick={()=>void change('remove')}>Remove saved email</button>
    </div>}
    <p role="status" aria-live="polite" className="text-sm">{note}</p>
    <p className="muted text-sm">You can keep your email private and continue using your existing SoldKicks messages. <Link href="/profile/mail" className="underline">Open SoldKicks Mail</Link> to manage your inbox. {provided?'Your active SoldKicks address is available above.':'A SoldKicks address can be selected after its inbox is active and has received mail.'}</p>
  </section>;
}
