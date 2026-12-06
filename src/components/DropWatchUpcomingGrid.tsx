'use client';

import {useEffect,useState,useRef,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {upcomingGridState} from '@/lib/dropwatch-calendar';
import styles from './DropWatchShelf.module.css';

type Card={id:string;launchAt:number|null;content:ReactNode};

export default function DropWatchUpcomingGrid({cards,refreshOnExpire=false,requirePhoto=false,shelfLabel}:{cards:readonly Card[];refreshOnExpire?:boolean;requirePhoto?:boolean;shelfLabel?:string}){
  const router=useRouter();
  const [now,setNow]=useState<number|null>(null);
  const handled=useRef(new Set<string>());
  const {visible}=upcomingGridState(cards,now);

  useEffect(()=>{
    let timer:number|undefined;
    const tick=()=>{
      if(timer!==undefined)window.clearTimeout(timer);
      const current=Date.now();
      setNow(current);
      const {visible,nextExpiry}=upcomingGridState(cards,current);
      if(refreshOnExpire&&visible.length<cards.length){
        const remaining=new Set(visible.map(card=>card.id));
        const unhandled=cards.filter(card=>!remaining.has(card.id)&&!handled.current.has(card.id));
        if(unhandled.length){
          unhandled.forEach(card=>handled.current.add(card.id));
          router.refresh();
        }
      }
      if(nextExpiry!==null){
        // Browsers clamp timers to signed 32-bit durations.
        timer=window.setTimeout(tick,Math.min(2_147_483_647,Math.max(1,nextExpiry-current)));
      }
    };
    const updateWhenVisible=()=>{if(!document.hidden)tick();};
    timer=window.setTimeout(tick,0);
    document.addEventListener('visibilitychange',updateWhenVisible);
    window.addEventListener('pageshow',tick);
    return ()=>{
      if(timer!==undefined)window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',updateWhenVisible);
      window.removeEventListener('pageshow',tick);
    };
  },[cards,refreshOnExpire,router]);

  if(!visible.length)return <p className="text-sm text-zinc-300">No upcoming drops listed yet.</p>;
  return <ul aria-label={shelfLabel} tabIndex={shelfLabel?0:undefined} className={shelfLabel?styles.shelf:"grid grid-cols-2 gap-2 md:grid-cols-3 md:gap-3 xl:grid-cols-6"}>
    {visible.map(card=><li key={card.id} className={requirePhoto?'min-w-0 [&:has([data-dropwatch-photo-missing])]:hidden':'min-w-0'}>{card.content}</li>)}
  </ul>;
}
