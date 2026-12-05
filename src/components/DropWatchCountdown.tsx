'use client';

import {useEffect,useState} from 'react';

export default function DropWatchCountdown({launch,compact=false,releasedLabel='Launch time passed'}:{launch:string;compact?:boolean;releasedLabel?:string}){
  const [now,setNow]=useState<number|null>(null);
  useEffect(()=>{
    const tick=()=>setNow(Date.now());
    tick();
    const timer=window.setInterval(tick,1000*15);
    return ()=>window.clearInterval(timer);
  },[]);
  if(now===null)return null;
  const minutes=Math.ceil((Date.parse(launch)-now)/60000);
  if(!Number.isFinite(minutes))return null;
  return <p className={compact?"text-[11px] font-semibold tabular-nums text-[#ffac63]":"text-sm font-semibold tabular-nums text-[#ffac63]"}>
    {minutes<=0?releasedLabel:[
      Math.floor(minutes/1440)+'d',
      Math.floor(minutes/60)%24+'h',
      minutes%60+'m',
    ].join(' ')+(compact?' left':' until launch')}
  </p>;
}
