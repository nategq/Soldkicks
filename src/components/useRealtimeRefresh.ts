'use client';

import {useEffect,useState} from 'react';
import {browserDb} from '@/lib/browser';

export default function useRealtimeRefresh<T>(initial:T,enabled:boolean,load:(signal:AbortSignal)=>Promise<T>,table:'sneaker_listings'|'live_streams'='sneaker_listings',filter?:string) {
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
    const channel=db.channel(table+'-'+crypto.randomUUID())
      .on('postgres_changes',{event:'*',schema:'public',table,filter},refresh)
      .subscribe(status=>{if(status==='SUBSCRIBED') void refresh();});
    void refresh();
    const timer=setInterval(refresh,15000);
    return ()=>{controller.abort();clearInterval(timer);void db.removeChannel(channel);};
  },[enabled,load,table,filter]);
  return {value,failed};
}
