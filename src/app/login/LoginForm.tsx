'use client';
import Link from 'next/link';
import {useEffect,useState,type FormEvent} from 'react';
import {studioLandingPath} from '@/lib/studio-signin';
import {ordinarySellerEntry,ordinarySellerReturnPath,ordinarySellerSignUp} from '@/lib/ordinary-seller-signin';
import {signInWithReporting} from '@/lib/password-signin';
import {browserDb} from '@/lib/browser';
import {recoveryNotice,recoveryRetrySeconds} from '@/lib/password-recovery-request.mjs';

export default function LoginForm({hasLinkError,startRecovery=false,resetDone=false,buyNowSellerEntry=false,startSellerSignUp=false}:{hasLinkError:boolean;startRecovery?:boolean;resetDone?:boolean;buyNowSellerEntry?:boolean;startSellerSignUp?:boolean}){
  const [mode,setMode]=useState<'login'|'signup'|'magic'|'recovery'>(startRecovery?'recovery':startSellerSignUp?'signup':'login');
  const [note,setNote]=useState(hasLinkError?'This link expired or could not be verified. Request a new link and open the most recent email.':resetDone?'Password updated. Log in with your new password.':'');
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

  const landing=ordinarySellerReturnPath(buyNowSellerEntry?ordinarySellerEntry:null)??studioLandingPath;

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if (busy||(mode==='recovery'&&Date.now()<retryAt)) return;
    setNote('');
    const form=new FormData(event.currentTarget);
    const email=String(form.get('email')??'').trim();
    const password=String(form.get('password')||'');
    if(mode==='signup'&&form.get('terms')!=='on'){setNote('Please accept the terms to create an account.');return;}
    // Signup metadata is only for email and navigation; Stripe controls seller access.
    const signupIntent=form.get('signup_intent')==='seller'?'seller':'buyer';
    const emailRedirectTo=window.location.origin+'/auth/callback';
    setBusy(true);
    try {
      const auth=browserDb().auth;
      if(mode==='recovery'){
        const {error}=await auth.resetPasswordForEmail(email,{redirectTo:emailRedirectTo});
        setNote(recoveryNotice(error));
      } else if (mode==='login') {
        await signInWithReporting(email,password);
        // Reload server-rendered navigation with the updated session.
        window.location.assign(landing);
      } else {
        const {data,error}=mode==='magic'
          ? await auth.signInWithOtp({email,options:{emailRedirectTo,shouldCreateUser:false}})
          : await auth.signUp({email,password,options:{emailRedirectTo,data:{signup_intent:signupIntent,...(buyNowSellerEntry&&signupIntent==='seller'?{seller_entry:ordinarySellerEntry}:{}),terms_version:"2026-11-30",terms_accepted_at:new Date().toISOString()}}});
        if (error) throw error;
        // Reload server-rendered navigation with the updated session.
        if (data.session) window.location.assign(landing);
        else setNote(mode==='signup'?'Welcome to SoldKicks. If a verification email is sent, open the most recent message to confirm your email.':'Check your email and open the most recent sign-in link.');
      }
    } catch(error){
      setNote(mode==='recovery'?recoveryNotice(error instanceof Error?error:undefined):(error as Error).message);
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
    <p className="text-sm">{buyNowSellerEntry?'Buy Now seller setup':'Buyer & seller sign-in'}</p><h1 className="!text-3xl">{mode==='login'?'Log in to SoldKicks':mode==='signup'?'Create your SoldKicks account':mode==='recovery'?'Reset your password':'Get a sign-in link'}</h1>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} className={mode==='login'?'primary ring-2 ring-white':''} onClick={()=>{setMode('login');setNote('');}} aria-pressed={mode==='login'}>Log In</button>
      <button type="button" disabled={busy} className={mode==='signup'?'primary ring-2 ring-white':''} onClick={()=>{setMode('signup');setNote('');}} aria-pressed={mode==='signup'}>Sign Up</button>
      <button type="button" disabled={busy} className={mode==='magic'?'primary ring-2 ring-white':''} onClick={()=>{setMode('magic');setNote('');}} aria-pressed={mode==='magic'}>Magic Link</button>
    </div>
    <form onSubmit={submit} className="grid gap-4">
      <label>Email<input name="email" type="email" autoComplete="email" required/></label>
      {mode!=='magic'&&mode!=='recovery'&&<label>Password<input name="password" type="password" minLength={8} autoComplete={mode==='signup'?'new-password':'current-password'} required/></label>}
      {mode==='login'&&<button type="button" className="justify-self-start !border-0 !bg-transparent !px-0 underline underline-offset-4" disabled={busy} onClick={()=>{setMode('recovery');setNote('');}}>Forgot Password?</button>}
      {mode==='signup'&&<details className="rounded-lg border border-zinc-700 px-3 py-2 text-sm"><summary className="min-h-8 cursor-pointer font-semibold">Want to sell on SoldKicks?</summary><label>What would you like to do?
        <select name="signup_intent" defaultValue={buyNowSellerEntry?'seller':'buyer'}>
          <option value="buyer">Buy sneakers</option>
          <option value="seller">{buyNowSellerEntry?'Set up to sell sneakers':'Sell sneakers (coming soon)'}</option>
        </select>
      </label><p className="muted mt-2">{buyNowSellerEntry?'Confirm your email to continue to Buy Now seller setup. You’ll need Stripe verification before you can sell.':'Seller verification is separate. You can browse as soon as your email is confirmed.'}</p></details>}
      {mode==="signup"&&<label className="flex items-start gap-2"><input type="checkbox" name="terms" required className="!w-auto"/><span>I agree to the <Link className="underline" href="/terms" aria-haspopup="dialog">Terms of Service</Link> and acknowledge the <Link className="underline" href="/privacy" aria-haspopup="dialog">Privacy Policy</Link>.</span></label>}
      <button className="primary" disabled={busy||(mode==='recovery'&&retrySeconds>0)}>{busy?(mode==='signup'?'Creating account…':(mode==='magic'||mode==='recovery')?'Sending link…':'Logging in…'):mode==='recovery'?(retrySeconds>0?`Try again in ${retrySeconds}s`:retryAt?'Send another reset link':'Send reset link'):mode==='magic'?'Email me a link':mode==='signup'?'Create account':'Log In'}</button>
    </form>
    {mode==='recovery'&&<button type="button" className="underline" disabled={busy} onClick={()=>{setMode('login');setNote('');}}>Back to log in</button>}
    <p role="status">{note}</p>
    {buyNowSellerEntry&&mode==='login'&&<Link className="button min-h-11" href={ordinarySellerSignUp}>Create an account to sell</Link>}
  </section>;
}
