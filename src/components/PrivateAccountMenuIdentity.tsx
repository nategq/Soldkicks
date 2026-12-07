'use client';

import {useEffect,useState} from 'react';
import SignedInAccountLabel from './SignedInAccountLabel';
import type {SignedInAccount} from '@/lib/signed-in-account';
import {browserDb} from '@/lib/browser';

export default function PrivateAccountMenuIdentity(){
  const [account,setAccount]=useState<SignedInAccount|null>(null);
  useEffect(()=>{
    let controller:AbortController|undefined;
    function hide(){
      controller?.abort();
      setAccount(null);
    }
    async function refresh(){
      hide();
      if(document.visibilityState!=='visible')return;
      const request=new AbortController();
      controller=request;
      try{
        const response=await fetch('/api/profile/current-account',{
          credentials:'same-origin',cache:'no-store',signal:request.signal,
        });
        if(!response.ok)return;
        const body=await response.json();
        if(!request.signal.aborted&&typeof body.account?.email==='string'&&typeof body.account.verified==='boolean')
          setAccount(body.account);
      }catch{/* The menu remains usable if the private identity is unavailable. */}
    }
    void refresh();
    const {data:{subscription}}=browserDb().auth.onAuthStateChange((event)=>{
      if(event==='SIGNED_OUT')hide();
      if(event==='SIGNED_IN'||event==='USER_UPDATED')void refresh();
    });
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',refresh);
    return ()=>{
      controller?.abort();
      subscription.unsubscribe();
      document.removeEventListener('visibilitychange',refresh);
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',refresh);
    };
  },[]);
  return account?<div className="px-2 pb-2"><SignedInAccountLabel account={account}/></div>:null;
}
