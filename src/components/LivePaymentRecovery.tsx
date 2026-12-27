'use client';
import {useEffect,useRef,useState} from 'react';
import {send} from '@/lib/market';

type Decline={id:string;listingId:string;title:string;needsAction?:boolean;state?:string};

export default function LivePaymentRecovery({roomId,exceptListingId,emptyMessage,onRestart}:{roomId?:string;exceptListingId?:string;emptyMessage?:string;onRestart?:()=>void}){
  const [declines,setDeclines]=useState<Decline[]>([]);
  const visible=declines.filter(item=>item.listingId!==exceptListingId||!exceptListingId);
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState<string|null>(null);
  const busyRef=useRef(false);
  useEffect(()=>{
    let active=true, pending=false;
    const controller=new AbortController();
    async function refresh(){
      if(document.hidden||pending||busyRef.current) return;
      pending=true;
      try{
        const response=await fetch('/api/live-payment-recovery'+(roomId?'?roomId='+encodeURIComponent(roomId):''),
          {cache:'no-store',signal:controller.signal});
        if(!response.ok) return;
        const rows=await response.json() as Decline[];
        if(active&&!busyRef.current) setDeclines(rows);
      }catch{/* Retry on the next refresh. */}
      finally{pending=false;}
    }
    void refresh();
    const timer=window.setInterval(refresh,roomId?3000:6000);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{active=false;controller.abort();window.clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
  },[roomId]);
  async function restart(id:string){
    if(busyRef.current) return;
    busyRef.current=true;
    setBusy(id);
    setNotice('');
    try{
      const result=await send('live-payment-recovery',{orderId:id});
      setDeclines(current=>current.filter(item=>item.id!==id));
      setNotice(result.restarted?'Auction restarted with a 30-second timer.':'Sneaker relisted in your live queue.');
      onRestart?.();
    }catch(error){setNotice((error as Error).message);}
    finally{busyRef.current=false;setBusy(null);}
  }
  if(!visible.length&&!notice) return emptyMessage?<p className="muted text-sm">{emptyMessage}</p>:null;
  return <section className="space-y-2" aria-label="Live auction payment alerts">
    {visible.map(item=><div key={item.id} className="rounded-xl border border-orange-500/60 p-3">
      <p role="alert"><strong>{item.state==='canceled'?'Payment canceled · Not sold':item.needsAction?'Buyer approval required · Not sold':'Payment declined · Not sold'}</strong> · {item.title}</p>
      <button className="mt-2" disabled={busy!==null} onClick={()=>void restart(item.id)}>
        {busy===item.id?'Closing unpaid checkout…':'Restart Auction / Relist'}
      </button>
    </div>)}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
