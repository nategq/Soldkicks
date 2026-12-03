'use client';

import {useEffect,useState} from 'react';
import {browserDb} from '@/lib/browser';

export default function useListingRefresh<T>(initial:T,enabled:boolean,load:(signal:AbortSignal)=>Promise<T>) {
  const [value,setValue]=useState(initial);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    if(!enabled) return;
    const db=browserDb();
    const controller=new AbortController();
    let running=false;
    let changed=false;
    async function refresh(){
      changed=true;
      if(running || controller.signal.aborted) return;
      running=true;
      while(changed && !controller.signal.aborted){
        changed=false;
        try{
          const data=await load(controller.signal);
          if(!changed && !controller.signal.aborted){
            setValue(data);
            setFailed(false);
          }
        }catch{
          if(!controller.signal.aborted) setFailed(true);
        }
      }
      running=false;
    }
    const channel=db.channel('listing-feed-'+crypto.randomUUID())
      .on('postgres_changes',{event:'*',schema:'public',table:'sneaker_listings'},refresh)
      .subscribe(status=>{if(status==='SUBSCRIBED') void refresh();});
    void refresh();
    const timer=setInterval(refresh,15000);
    return ()=>{controller.abort();clearInterval(timer);void db.removeChannel(channel);};
  },[enabled,load]);
  return {value,failed};
}
