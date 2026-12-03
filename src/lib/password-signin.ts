'use client';
import {browserDb} from '@/lib/browser';

export async function signInWithReporting(email:string,password:string){
  const response=await fetch('/api/auth/password',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password}),
  });
  if(response.status===429){
    // Upstream per-client rate limits still apply.
    const {error}=await browserDb().auth.signInWithPassword({email,password});
    if(error) throw error;
    return;
  }
  const result=await response.json();
  if(!response.ok||result.signedIn!==true) throw new Error(result.error||'Could not sign in.');
}
