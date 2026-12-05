'use client';

import {useEffect,useRef} from 'react';
import {browserDb} from '@/lib/browser';

export default function StorefrontVisit({sellerId,rememberForBuyer=false}:{sellerId:string;rememberForBuyer?:boolean}){
  const tracked=useRef<string|null>(null);
  const remembered=useRef<string|null>(null);
  useEffect(()=>{
    if(navigator.doNotTrack==='1' || (navigator as Navigator&{globalPrivacyControl?:boolean}).globalPrivacyControl) return;
    if(rememberForBuyer&&remembered.current!==sellerId){
      remembered.current=sellerId;
      void (async()=>{await browserDb().rpc('record_buyer_seller_visit',{p_seller:sellerId});})().catch(()=>{});
    }
    if(tracked.current===sellerId) return;
    try{
      const key='sk-analytics-session';
      const session=sessionStorage.getItem(key)??crypto.randomUUID();
      sessionStorage.setItem(key,session);
      tracked.current=sellerId;
      navigator.sendBeacon('/api/analytics/track',JSON.stringify({
        id:crypto.randomUUID(),session_id:session,path:'/sellers/'+sellerId,source:'Direct',duration_seconds:0,
      }));
    }catch{/* Browsing still works when analytics storage is unavailable. */}
  },[sellerId,rememberForBuyer]);
  return null;
}
