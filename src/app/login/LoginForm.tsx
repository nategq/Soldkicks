'use client';
import Link from 'next/link';
import {useEffect,useState,type FormEvent} from 'react';
import {studioLandingPath} from '@/lib/studio-signin';
import {signInWithReporting} from '@/lib/password-signin';
import {browserDb} from '@/lib/browser';
import {recoveryNotice,recoveryPrivacyNotice,recoveryRetrySeconds} from '@/lib/password-recovery-request.mjs';

type Mode='login'|'signup'|'magic'|'recovery';
type Notice={message:string;checkInbox?:boolean};

export default function LoginForm({hasLinkError,startRecovery=false,resetDone=false}:{hasLinkError:boolean;startRecovery?:boolean;resetDone?:boolean}){
  const [mode,setMode]=useState<Mode>(startRecovery?'recovery':'login');
  const [notice,setNotice]=useState<Notice|null>(hasLinkError
    ?{message:'This link expired or could not be verified. Request a new link and open the most recent email.'}
    :resetDone?{message:'Password updated. Log in with your new password.'}:null);
  const [busy,setBusy]=useState(false);
  const [retryAt,setRetryAt]=useState(0);
  const [retrySeconds,setRetrySeconds]=useState(0);
  useEffect(()=>{
    if(!retryAt)return;
    const timer=window.setInterval(()=>{
      const remaining=Math.max(0,Math.ceil((retryAt-Date.now())/1000));
      setRetrySeconds(remaining);
      if(!remaining)window.clearInterval(timer);
    },250);
    return ()=>window.clearInterval(timer);
  },[retryAt]);

  function changeMode(nextMode:Mode){
    setMode(nextMode);
    setNotice(null);
  }

  function showRecoveryNotice(error:Parameters<typeof recoveryNotice>[0]){
    const message=recoveryNotice(error);
    setNotice({message,checkInbox:message===recoveryPrivacyNotice});
  }

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if (busy||(mode==='recovery'&&Date.now()<retryAt)) return;
    setNotice(null);
    const form=new FormData(event.currentTarget);
    const email=String(form.get('email')??'').trim();
    const password=String(form.get('password')||'');
    if(mode==='signup'&&form.get('terms')!=='on'){setNotice({message:'Please accept the terms to create an account.'});return;}
    // Signup intent personalizes the verification email only; Stripe controls seller access.
    const signupIntent=form.get('signup_intent')==='seller'?'seller':'buyer';
    const emailRedirectTo=window.location.origin+'/auth/callback';
    setBusy(true);
    try {
      const auth=browserDb().auth;
      if(mode==='recovery'){
        const {error}=await auth.resetPasswordForEmail(email,{redirectTo:emailRedirectTo});
        showRecoveryNotice(error);
      } else if (mode==='login') {
        await signInWithReporting(email,password);
        // Reload server-rendered navigation with the updated session.
        window.location.assign(studioLandingPath);
      } else {
        const {data,error}=mode==='magic'
          ? await auth.signInWithOtp({email,options:{emailRedirectTo,shouldCreateUser:false}})
          : await auth.signUp({email,password,options:{emailRedirectTo,data:{signup_intent:signupIntent,terms_version:"2026-11-30",terms_accepted_at:new Date().toISOString()}}});
        if (error) throw error;
        // Reload server-rendered navigation with the updated session.
        if (data.session) window.location.assign(studioLandingPath);
        else setNotice({checkInbox:true,message:mode==='signup'
          ?'Open the latest “Welcome to SoldKicks! Verify your email” message and follow the steps to verify your address and open your dashboard. Check spam or junk if it’s missing. Already verified? Log in.'
          :'Open the latest SoldKicks email to sign in with your one-time link. Check spam or junk if you don’t see it.'});
      }
    } catch(error){
      if(mode==='recovery')showRecoveryNotice(error instanceof Error?error:undefined);
      else setNotice({message:error instanceof Error?error.message:'Something went wrong. Please try again.'});
    }
    finally {
      if(mode==='recovery'){
        setRetryAt(Date.now()+recoveryRetrySeconds*1000);
        setRetrySeconds(recoveryRetrySeconds);
      }
      setBusy(false);
    }
  }
  return <section className="panel mx-auto max-w-md space-y-5">
    <p className="text-sm">Buyer &amp; seller sign-in</p><h1 className="!text-3xl">{mode==='login'?'Log in to SoldKicks':mode==='signup'?'Create your SoldKicks account':mode==='recovery'?'Reset your password':'Get a sign-in link'}</h1>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} className={mode==='login'?'primary ring-2 ring-white':''} onClick={()=>changeMode('login')} aria-pressed={mode==='login'}>Log In</button>
      <button type="button" disabled={busy} className={mode==='signup'?'primary ring-2 ring-white':''} onClick={()=>changeMode('signup')} aria-pressed={mode==='signup'}>Sign Up</button>
      <button type="button" disabled={busy} className={mode==='magic'?'primary ring-2 ring-white':''} onClick={()=>changeMode('magic')} aria-pressed={mode==='magic'}>Email sign-in link</button>
    </div>
    {mode==='signup'&&<p className="text-sm">Use an email you can access. Your welcome email will include a link to verify your address.</p>}
    {mode==='magic'&&<p className="text-sm">A Magic Link is a one-time email sign-in link. Use it to sign in without a password, not to change your password.</p>}
    {mode==='recovery'&&<p className="text-sm">Enter the email you used to sign up. The reset link lets you choose a new password.</p>}
    <form onSubmit={submit} className="grid gap-4">
      <label>Email<input name="email" type="email" autoComplete="email" required/></label>
      {mode!=='magic'&&mode!=='recovery'&&<label>Password<input name="password" type="password" minLength={8} autoComplete={mode==='signup'?'new-password':'current-password'} required/></label>}
      {mode==='login'&&<button type="button" className="justify-self-start !border-0 !bg-transparent !px-0 underline underline-offset-4" disabled={busy} onClick={()=>changeMode('recovery')}>Forgot Password?</button>}
      {mode==='signup'&&<details className="rounded-lg border border-zinc-700 px-3 py-2 text-sm"><summary className="min-h-8 cursor-pointer font-semibold">Want to sell on SoldKicks?</summary><label>What would you like to do?
        <select name="signup_intent" defaultValue="buyer">
          <option value="buyer">Buy sneakers</option>
          <option value="seller">Sell sneakers (coming soon)</option>
        </select>
      </label><p className="muted mt-2">Seller verification is separate. You can browse as soon as your email is confirmed.</p></details>}
      {mode==="signup"&&<label className="flex items-start gap-2"><input type="checkbox" name="terms" required className="!w-auto"/><span>I agree to the <Link className="underline" href="/terms" aria-haspopup="dialog">Terms of Service</Link> and acknowledge the <Link className="underline" href="/privacy" aria-haspopup="dialog">Privacy Policy</Link>.</span></label>}
      <button className="primary" disabled={busy||(mode==='recovery'&&retrySeconds>0)}>{busy?(mode==='signup'?'Creating account…':(mode==='magic'||mode==='recovery')?'Sending link…':'Logging in…'):mode==='recovery'?(retrySeconds>0?`Try again in ${retrySeconds}s`:retryAt?'Send another reset link':'Send reset link'):mode==='magic'?'Send sign-in link':mode==='signup'?'Create account':'Log In'}</button>
    </form>
    <div role="status" className={notice?'space-y-1 rounded-lg border border-sky-700 bg-sky-950/40 p-3 text-sm':'sr-only'}>
      {notice?.checkInbox&&<p className="font-semibold">Check your email</p>}
      {notice&&<p>{notice.message}</p>}
    </div>
    {mode==='recovery'&&<button type="button" className="underline" disabled={busy} onClick={()=>changeMode('login')}>Back to log in</button>}
  </section>;
}
