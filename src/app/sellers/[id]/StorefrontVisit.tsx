'use client';

import {useEffect,useRef} from 'react';

export default function StorefrontVisit({sellerId}:{sellerId:string}){
  const tracked=useRef<string|null>(null);
  useEffect(()=>{
    if(tracked.current===sellerId) return;
    if(navigator.doNotTrack==='1' || (navigator as Navigator&{globalPrivacyControl?:boolean}).globalPrivacyControl) return;
    try{
      const key='sk-analytics-session';
      const session=sessionStorage.getItem(key)??crypto.randomUUID();
      sessionStorage.setItem(key,session);
      tracked.current=sellerId;
      navigator.sendBeacon('/api/analytics/track',JSON.stringify({
        id:crypto.randomUUID(),session_id:session,path:'/sellers/'+sellerId,source:'Direct',duration_seconds:0,
      }));
    }catch{/* Browsing still works when analytics storage is unavailable. */}
  },[sellerId]);
  return null;
}
