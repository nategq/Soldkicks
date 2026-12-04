'use client';

import {useCallback,useEffect,useRef,useState} from 'react';

export type ModerationAccount={banned:boolean;muted:boolean;liveSuspended:boolean};
export type AccountAction='mute_user'|'unmute_user'|'ban_user'|'unban_user'|'suspend_live'|'restore_live';

export async function adminModeration<T>(payload:Record<string,unknown>,signal?:AbortSignal):Promise<T>{
  const response=await fetch('/api/admin/moderation',{
    method:'POST',credentials:'same-origin',cache:'no-store',signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),
  });
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data) throw new Error(typeof data?.error==='string'?data.error:'Moderation is temporarily unavailable.');
  return data;
}

export function useModerationFeed<T>(load:(signal:AbortSignal)=>Promise<T>,interval:number|null){
  const [data,setData]=useState<T|null>(null);
  const [error,setError]=useState('');
  const direct=useRef<(()=>void)|null>(null);
  const refresh=useCallback(()=>direct.current?.(),[]);

  useEffect(()=>{
    let controller:AbortController|null=null;
    let disposed=false;
    async function read(manual=false){
      if(disposed||document.visibilityState!=='visible'||controller&&!manual) return;
      controller?.abort();
      const current=new AbortController();
      controller=current;
      try{
        const result=await load(current.signal);
        if(!current.signal.aborted&&!disposed){setData(result);setError('');}
      }catch(error){
        if(!current.signal.aborted&&!disposed) setError((error as Error).message);
      }finally{if(controller===current) controller=null;}
    }
    function visibility(){
      if(document.visibilityState==='hidden'){controller?.abort();controller=null;}
      else void read();
    }
    const manual=()=>void read(true);
    direct.current=manual;
    const timer=interval!==null?window.setInterval(()=>void read(),interval):null;
    document.addEventListener('visibilitychange',visibility);
    void read();
    return ()=>{
      disposed=true;controller?.abort();
      if(timer!==null) window.clearInterval(timer);
      document.removeEventListener('visibilitychange',visibility);
      if(direct.current===manual) direct.current=null;
    };
  },[load,interval]);

  return {data,error,refresh};
}
