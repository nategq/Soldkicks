'use client';
import {useEffect,useState,type FormEvent} from 'react';
import {browserDb} from '@/lib/browser';

export default function Login(){
  const [mode,setMode]=useState<'login'|'signup'|'magic'>('login');
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{if(new URLSearchParams(window.location.search).has('error'))setNote('This link expired or could not be verified. Request a new one.');},[]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if (busy) return;
    setNote('');
    const form=new FormData(event.currentTarget);
    const email=String(form.get('email'));
    const password=String(form.get('password')||'');
    const emailRedirectTo=window.location.origin+'/auth/callback';
    setBusy(true);
    try {
      const auth=browserDb().auth;
      if (mode==='login') {
        const {error}=await auth.signInWithPassword({email,password});
        if (error) throw error;
        window.location.assign('/profile');
      } else {
        const {data,error}=mode==='magic'
          ? await auth.signInWithOtp({email,options:{emailRedirectTo}})
          : await auth.signUp({email,password,options:{emailRedirectTo}});
        if (error) throw error;
        if (data.session) window.location.assign('/profile');
        else setNote('Check your email and open the sign-in link in this browser.');
      }
    } catch(error){ setNote((error as Error).message); }
    finally {setBusy(false);}
  }
  return <section className="panel mx-auto max-w-md space-y-5">
    <h1 className="!text-3xl">{mode==='login'?'Log in to Sold Kicks':mode==='signup'?'Create your Sold Kicks account':'Get a sign-in link'}</h1>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} className={mode==='login'?'primary ring-2 ring-white':''} onClick={()=>{setMode('login');setNote('');}} aria-pressed={mode==='login'}>Log In</button>
      <button type="button" disabled={busy} className={mode==='signup'?'primary ring-2 ring-white':''} onClick={()=>{setMode('signup');setNote('');}} aria-pressed={mode==='signup'}>Sign Up</button>
      <button type="button" disabled={busy} className={mode==='magic'?'primary ring-2 ring-white':''} onClick={()=>{setMode('magic');setNote('');}} aria-pressed={mode==='magic'}>Magic Link</button>
    </div>
    <form onSubmit={submit} className="grid gap-4">
      <label>Email<input name="email" type="email" autoComplete="email" required/></label>
      {mode!=='magic'&&<label>Password<input name="password" type="password" minLength={8} autoComplete={mode==='signup'?'new-password':'current-password'} required/></label>}
      <button className="primary" disabled={busy}>{busy?(mode==='signup'?'Creating account…':mode==='magic'?'Sending link…':'Logging in…'):mode==='magic'?'Email me a link':mode==='signup'?'Create account':'Log In'}</button>
    </form>
    <p role="status">{note}</p>
  </section>;
}
