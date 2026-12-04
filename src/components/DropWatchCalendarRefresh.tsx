'use client';

import {useEffect,useRef} from 'react';
import {useRouter} from 'next/navigation';
import {easternCalendarDay,nextEasternCalendarDay} from '@/lib/dropwatch-calendar';

export default function DropWatchCalendarRefresh({initialDay}:{initialDay:string}){
  const router=useRouter();
  const refreshedDay=useRef(initialDay);
  useEffect(()=>{
    let timer:number|undefined;
    const tick=()=>{
      if(timer!==undefined)window.clearTimeout(timer);
      const now=Date.now();
      const today=easternCalendarDay(new Date(now));
      if(today!==initialDay&&refreshedDay.current!==today){
        refreshedDay.current=today;
        router.refresh();
      }
      timer=window.setTimeout(tick,Math.max(1,nextEasternCalendarDay(now)-now));
    };
    const updateWhenVisible=()=>{if(!document.hidden)tick();};
    tick();
    document.addEventListener('visibilitychange',updateWhenVisible);
    window.addEventListener('pageshow',tick);
    return ()=>{
      if(timer!==undefined)window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',updateWhenVisible);
      window.removeEventListener('pageshow',tick);
    };
  },[initialDay,router]);
  return null;
}
