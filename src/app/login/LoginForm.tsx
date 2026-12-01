'use client';
import {useState,type FormEvent} from 'react';
import {browserDb} from '@/lib/browser';

export default function LoginForm({hasLinkError}:{hasLinkError:boolean}){
  const [mode,setMode]=useState<'login'|'signup'|'magic'>('login');
  const [note,setNote]=useState(hasLinkError?'This link expired or could not be verified. Request a new one.':'');
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if (busy) return;
    setNote('');
    const form=new FormData(event.currentTarget);
    const email=String(form.get('email'));
    const password=String(form.get('password')||'');
    if(mode==='signup'&&form.get('terms')!=='on'){setNote('Please accept the terms to create an account.');return;}
    const emailRedirectTo=window.location.origin+'/auth/callback';
    setBusy(true);
    try {
      const auth=browserDb().auth;
      if (mode==='login') {
        const {error}=await auth.signInWithPassword({email,password});
        if (error) throw error;
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Reload server-rendered navigation with the updated session.
        window.location.assign('/profile');
      } else {
        const {data,error}=mode==='magic'
          ? await auth.signInWithOtp({email,options:{emailRedirectTo,shouldCreateUser:false}})
          : await auth.signUp({email,password,options:{emailRedirectTo,data:{username_required:true,terms_version:"2026-11-30",terms_accepted_at:new Date().toISOString()}}});
        if (error) throw error;
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Reload server-rendered navigation with the updated session.
        if (data.session) window.location.assign('/profile');
        else setNote('Check your email and open the sign-in link in this browser.');
      }
    } catch(error){ setNote((error as Error).message); }
    finally {setBusy(false);}
  }
  return <section className="panel mx-auto max-w-md space-y-5">
    <p className="text-sm">Customer &amp; seller login · <a className="underline" href="/admin">Admin portal</a></p><h1 className="!text-3xl">{mode==='login'?'Log in to SoldKicks':mode==='signup'?'Create your SoldKicks account':'Get a sign-in link'}</h1>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} className={mode==='login'?'primary ring-2 ring-white':''} onClick={()=>{setMode('login');setNote('');}} aria-pressed={mode==='login'}>Log In</button>
      <button type="button" disabled={busy} className={mode==='signup'?'primary ring-2 ring-white':''} onClick={()=>{setMode('signup');setNote('');}} aria-pressed={mode==='signup'}>Sign Up</button>
      <button type="button" disabled={busy} className={mode==='magic'?'primary ring-2 ring-white':''} onClick={()=>{setMode('magic');setNote('');}} aria-pressed={mode==='magic'}>Magic Link</button>
    </div>
    <form onSubmit={submit} className="grid gap-4">
      <label>Email<input name="email" type="email" autoComplete="email" required/></label>
      {mode!=='magic'&&<label>Password<input name="password" type="password" minLength={8} autoComplete={mode==='signup'?'new-password':'current-password'} required/></label>}
      {mode==="signup"&&<label className="flex items-start gap-2"><input type="checkbox" name="terms" required className="!w-auto"/><span>I agree to the <a className="underline" href="/terms" target="_blank" rel="noopener">Terms of Service</a> and acknowledge the <a className="underline" href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>}
      <button className="primary" disabled={busy}>{busy?(mode==='signup'?'Creating account…':mode==='magic'?'Sending link…':'Logging in…'):mode==='magic'?'Email me a link':mode==='signup'?'Create account':'Log In'}</button>
    </form>
    <p role="status">{note}</p>
  </section>;
}
