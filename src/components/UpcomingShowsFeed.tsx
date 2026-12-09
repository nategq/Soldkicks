'use client';

import {useEffect,useState} from 'react';
import type {UpcomingShow} from '@/lib/scheduled-live-shows';
import UpcomingShows from './UpcomingShows';

export default function UpcomingShowsFeed(){
  const [state,setState]=useState<{shows:UpcomingShow[];signedIn:boolean}|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    async function read(){
      try{
        const r=await fetch('/api/live-shows',{cache:'no-store',signal:controller.signal});
        if(!r.ok)throw Error();
        const data=await r.json() as {shows:UpcomingShow[];signedIn:boolean};
        if(!controller.signal.aborted)setState(data);
      }catch{
        if(!controller.signal.aborted)setState({shows:[],signedIn:false});
      }
    }
    void read();
    return ()=>controller.abort();
  },[]);
  return state?<UpcomingShows {...state} anchor/>:<p id="upcoming-shows" className="muted scroll-mt-28 text-xs" aria-busy="true">Loading upcoming shows…</p>;
}
