'use client';

import {useEffect,useState} from 'react';
import {browserDb} from '@/lib/browser';

const warningCopy='SoldKicks moderation has issued an official warning. Please follow our Terms and Live Room rules.';

export default function LiveRoomOfficialWarning({roomId}:{roomId:string}){
  const [shown,setShown]=useState(false);
  useEffect(()=>{
    const client=browserDb();
    let disposed=false,version=0;
    async function refresh(){
      if(document.visibilityState!=='visible')return;
      const mine=++version;
      const {data,error}=await client.from('marketplace_public_live_warnings').select('id')
        .eq('room_id',roomId).order('created_at',{ascending:false}).limit(1).maybeSingle();
      if(!disposed&&version===mine&&!error)setShown(Boolean(data));
    }
    const channel=client.channel('official-moderation-'+roomId).on('postgres_changes',
      {event:'INSERT',schema:'public',table:'marketplace_public_live_warnings',filter:'room_id=eq.'+roomId},()=>void refresh()).subscribe();
    const interval=window.setInterval(()=>void refresh(),5000);
    const visibility=()=>void refresh();
    document.addEventListener('visibilitychange',visibility);
    void refresh();
    return ()=>{disposed=true;clearInterval(interval);document.removeEventListener('visibilitychange',visibility);void client.removeChannel(channel);};
  },[roomId]);
  return shown?<p role="status" className="rounded-xl border border-orange-400/60 bg-orange-950 px-3 py-2 text-sm text-orange-100">
    <strong>Official SoldKicks warning:</strong> {warningCopy}
  </p>:null;
}
