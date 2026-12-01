'use client';
import {useBroadcast} from '@/components/BroadcastContext';
import {useState} from 'react';
import {browserDb} from '@/lib/browser';
export default function SignOut({switchAccount=false}:{switchAccount?:boolean}){
 const {session}=useBroadcast();
 const [busy,setBusy]=useState(false);
 const [note,setNote]=useState('');
 async function logout(){
  if(session){setNote('End your camera session in Seller Studio before signing out.');return;}
  setBusy(true);setNote('');
  try{
   const {error}=await browserDb().auth.signOut({scope:'local'});
   if(error)throw error;
   window.location.replace(new URL(switchAccount?'/login':'/',window.location.origin).href);
  }catch{setNote('Unable to sign out. Please try again.');setBusy(false);}
 }
 return <div><button type="button" disabled={busy} onClick={logout} className="button text-sm">{busy?'Signing out…':switchAccount?'Switch Account':'Sign Out'}</button>{note&&<p role="alert">{note}</p>}</div>;
}
