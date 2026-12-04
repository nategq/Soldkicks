'use client';
// Start a fresh document after sign-in so server-rendered admin routes use the new session.
/* eslint-disable @next/next/no-location-assign-relative-destination */
import HomeLink from '@/components/HomeLink';
import Link from 'next/link';
import SignOut from '@/components/SignOut';
import {useState,type FormEvent} from 'react';
import {browserDb} from '@/lib/browser';
export default function AdminLogin({message,signedIn=false}:{message:string;signedIn?:boolean}){const [note,N]=useState(''),[busy,B]=useState(false);async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);B(true);N('');try{const {error}=await browserDb().auth.signInWithPassword({email:String(f.get('email')),password:String(f.get('password'))});if(error)throw error;location.assign('/admin')}catch{N('Sign-in failed. Check your credentials.')}finally{B(false)}}return <section className="panel mx-auto max-w-md space-y-4"><h1>SoldKicks Admin Login</h1><p>{message}</p><HomeLink className="button">← Home</HomeLink>{signedIn&&<SignOut switchAccount/>}<form className="grid gap-4" onSubmit={submit}><label>Email<input name="email" type="email" required autoComplete="username"/></label><label>Password<input name="password" type="password" required autoComplete="current-password"/></label><button className="primary" disabled={busy}>{busy?'Signing in…':'Sign in'}</button></form><p role="status">{note}</p><Link href="/login">Account recovery / magic link</Link></section>}
