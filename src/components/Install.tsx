'use client';
import {useEffect} from 'react';

export default function Install(){
  useEffect(()=>{
    if(process.env.NODE_ENV==='production' && 'serviceWorker' in navigator){
      void navigator.serviceWorker.register('/sw.js').catch(console.error);
    }
  },[]);
  return null;
}
