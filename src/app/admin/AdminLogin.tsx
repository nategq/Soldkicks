'use client';
// Start a fresh document after sign-in so server-rendered admin routes use the new session.
/* eslint-disable @next/next/no-location-assign-relative-destination */
import Link from 'next/link';
import SignOut from '@/components/SignOut';
import {useState,type FormEvent} from 'react';
import {signInWithReporting} from '@/lib/password-signin';
export default function AdminLogin({message,signedIn=false}:{message:string;signedIn?:boolean}){const [note,N]=useState(''),[busy,B]=useState(false);async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);B(true);N('');try{await signInWithReporting(String(f.get('email')),String(f.get('password')));location.assign('/admin')}catch{N('Sign-in failed. Check your credentials.')}finally{B(false)}}return <section className="panel mx-auto max-w-md space-y-4"><h1>SoldKicks Admin Login</h1><p>{message}</p><Link href="/" className="button">← Home</Link>{signedIn&&<SignOut switchAccount/>}<form className="grid gap-4" onSubmit={submit}><label>Email<input name="email" type="email" required autoComplete="username"/></label><label>Password<input name="password" type="password" required autoComplete="current-password"/></label><button className="primary" disabled={busy}>{busy?'Signing in…':'Sign in'}</button></form><p role="status">{note}</p><a href="/login">Account recovery / magic link</a></section>}
