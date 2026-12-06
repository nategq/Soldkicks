'use client';

import {useEffect,useRef} from 'react';
import {useRouter} from 'next/navigation';
import {easternCalendarDay,nextEasternCalendarDay} from '@/lib/dropwatch-calendar';

export default function DropWatchCalendarRefresh({initialDay,nextLaunchAt=null}:{initialDay:string;nextLaunchAt?:number|null}){
  const router=useRouter();
  const refreshedDay=useRef(initialDay);
  const refreshedLaunch=useRef<number|null>(null);
  useEffect(()=>{
    let timer:number|undefined;
    const tick=()=>{
      if(timer!==undefined)window.clearTimeout(timer);
      const now=Date.now();
      const today=easternCalendarDay(new Date(now));
      const dayChanged=today!==initialDay&&refreshedDay.current!==today;
      const launched=nextLaunchAt!==null&&now>=nextLaunchAt&&refreshedLaunch.current!==nextLaunchAt;
      if(dayChanged||launched){
        if(dayChanged)refreshedDay.current=today;
        if(launched)refreshedLaunch.current=nextLaunchAt;
        router.refresh();
      }
      const deadline=Math.min(nextEasternCalendarDay(now),nextLaunchAt!==null&&nextLaunchAt>now?nextLaunchAt:Infinity);
      timer=window.setTimeout(tick,Math.max(1,deadline-now));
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
  },[initialDay,nextLaunchAt,router]);
  return null;
}
