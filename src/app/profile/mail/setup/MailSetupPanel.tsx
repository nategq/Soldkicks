'use client';

import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {soldKicksMailForwarding,soldKicksMailLimits,soldKicksMailRules} from '@/lib/soldkicks-mail-setup-copy';

type Settings={verified:boolean;mailbox:null|{address:string;forwardEnabled:boolean}};

async function requestSettings(options:RequestInit={}):Promise<Settings>{
  const result=await fetch(options.method==='POST'?'/api/mail':'/api/mail?settings=1',{cache:'no-store',credentials:'same-origin',...options});
  const data=await result.json().catch(()=>null);
  if(!result.ok||!data)throw new Error(data?.error||'Email setup could not be loaded. Try again.');
  return data;
}

export default function MailSetupPanel(){
  const [settings,setSettings]=useState<Settings|null>(null);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const mailbox=settings?.mailbox;
  useEffect(()=>{
    const request=new AbortController();
    void requestSettings({signal:request.signal}).then(setSettings).catch(e=>{
      if(!request.signal.aborted)setError(e instanceof Error?e.message:'Email setup could not be loaded.');
    });
    return ()=>request.abort();
  },[]);

  async function setForwarding(enabled:boolean){
    if(!mailbox||pending.current)return;
    pending.current=true;
    setBusy(true);
    setNotice('');
    setError('');
    try{
      await requestSettings({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'forward',enabled})});
      setSettings(current=>current?.mailbox?{...current,mailbox:{...current.mailbox,forwardEnabled:enabled}}:current);
      setNotice(enabled?'Forwarding is on.':'Forwarding is paused.');
    }catch(e){
      setError(e instanceof Error?e.message:'Could not update forwarding. Try again.');
    }finally{
      pending.current=false;
      setBusy(false);
    }
  }

  async function copyAddress(){
    if(!mailbox)return;
    setNotice('');
    try{await navigator.clipboard.writeText(mailbox.address);setNotice('Email address copied.');}
    catch{setNotice('Copy unavailable. Select and copy your address above.');}
  }

  return <div className="space-y-3">
    <div role="status" className="text-sm">{notice}</div>
    {error&&<p role="alert" className="rounded-lg border border-[#F58426] px-3 py-2">{error}</p>}
    <section className="panel space-y-3">
      <h2>Your SoldKicks email</h2>
      {mailbox ? <>
        <p className="break-all font-semibold">{mailbox.address}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={()=>void copyAddress()}>Copy Email</button>
          <Link href="/profile/mail" className="button border-[#F58426]! bg-[#006BB6]! text-white">Open SoldKicks Inbox 📧</Link>
        </div>
      </>:settings ? <>
        <p>{settings.verified?'You don’t have an address yet. Claim one in SoldKicks Mail.':'Verify your personal sign-in email before setting up SoldKicks Mail.'}</p>
        <Link href="/profile/mail" className="button border-[#F58426]! bg-[#006BB6]! text-white">Open SoldKicks Mail 📧</Link>
      </>:!error ? <p className="muted">Loading your email settings…</p>:null}
    </section>
    <section className="panel space-y-3">
      <h2>iPhone &amp; personal device setup 📱</h2>
      <p>Read, send, and reply in SoldKicks Webmail. It doesn’t use IMAP or SMTP, so there are no server settings or passwords to enter in your Mail app.</p>
      <div className="space-y-2 rounded-lg border border-[#103e64] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-start gap-2 font-semibold">
            <input className="w-auto" type="checkbox" role="switch" disabled={!mailbox||busy} checked={mailbox?.forwardEnabled??false}
              onChange={event=>void setForwarding(event.target.checked)}/>
            <span>Forward copies to my verified sign-in email</span>
          </label>
          {mailbox&&<span className="rounded-full border border-[#F58426]/60 px-2 py-0.5 text-xs font-semibold">{mailbox.forwardEnabled?'Active':'Paused'}</span>}
        </div>
        <p className="muted text-sm">Your personal provider (such as Gmail, iCloud, or Yahoo) delivers the copy. Enable notifications for that account on your device. Reply from SoldKicks to use your @soldkicks.com address.</p>
        <p className="muted text-sm">{soldKicksMailForwarding}</p>
      </div>
      <div className="space-y-2">
        <h3 className="font-semibold">Add the inbox to your iPhone Home Screen</h3>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Open <Link className="underline" href="/profile/mail">soldkicks.com/profile/mail</Link> in Safari and sign in if asked.</li>
          <li>Tap <strong>Share</strong> (or the page menu, then <strong>Share</strong>).</li>
          <li>Tap <strong>Add to Home Screen</strong>. If shown, turn on <strong>Open as Web App</strong>, then tap <strong>Add</strong>.</li>
        </ol>
        <p className="muted text-sm">Tap the new icon to open your inbox. On other devices, bookmark the inbox or use personal email forwarding.</p>
      </div>
    </section>
    <section className="panel space-y-2">
      <h2>Email limits &amp; rules 5️⃣</h2>
      <p>{soldKicksMailRules}</p>
      <p>Send new mail to a SoldKicks address or an existing order contact. You can reply to a message already in your inbox.</p>
      <p>{soldKicksMailLimits}</p>
    </section>
  </div>;
}
