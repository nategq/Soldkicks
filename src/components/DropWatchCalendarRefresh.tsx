'use client';

import {useEffect,useRef} from 'react';
import {useRouter} from 'next/navigation';
import {easternCalendarDay,nextEasternCalendarDay} from '@/lib/dropwatch-calendar';

export default function DropWatchCalendarRefresh({initialDay,nextLaunchAt=null}:{initialDay:string;nextLaunchAt?:number|null}){
  const router=useRouter();
  const refreshedDay=useRef(initialDay);
  const refreshedLaunch=useRef<number|null>(null);
  const refreshedAt=useRef<number|null>(null);
  useEffect(()=>{
    let timer:number|undefined;
    const tick=()=>{
      if(timer!==undefined)window.clearTimeout(timer);
      const now=Date.now();
      const today=easternCalendarDay(new Date(now));
      const dayChanged=today!==initialDay&&refreshedDay.current!==today;
      const launched=nextLaunchAt!==null&&now>=nextLaunchAt&&refreshedLaunch.current!==nextLaunchAt;
      if(refreshedAt.current===null)refreshedAt.current=now;
      if(dayChanged||launched){
        if(dayChanged)refreshedDay.current=today;
        if(launched)refreshedLaunch.current=nextLaunchAt;
        refreshedAt.current=now;
        router.refresh();
      }
      const deadline=Math.min(nextEasternCalendarDay(now),nextLaunchAt!==null&&nextLaunchAt>now?nextLaunchAt:Infinity);
      timer=window.setTimeout(tick,Math.max(1,deadline-now));
    };
    // Returning to a long-open page picks up a daily import or postponed
    // dates from the existing cache, without adding an always-on provider poll.
    const updateWhenVisible=()=>{
      if(document.hidden)return;
      tick();
      const now=Date.now();
      if(refreshedAt.current!==null&&now-refreshedAt.current>=15*60*1000){
        refreshedAt.current=now;
        router.refresh();
      }
    };
    tick();
    document.addEventListener('visibilitychange',updateWhenVisible);
    window.addEventListener('pageshow',updateWhenVisible);
    window.addEventListener('focus',updateWhenVisible);
    return ()=>{
      if(timer!==undefined)window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',updateWhenVisible);
      window.removeEventListener('pageshow',updateWhenVisible);
      window.removeEventListener('focus',updateWhenVisible);
    };
  },[initialDay,nextLaunchAt,router]);
  return null;
}
