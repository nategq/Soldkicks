'use client';

import {useRouter} from 'next/navigation';

export default function DropWatchMonthSelect({base,year,month,periods,labels}:{
  base:string;year:number;month:number;periods:readonly {year:number;month:number}[];labels:readonly string[];
}){
  const router=useRouter();
  const href=(y:number,m:number)=>base+'?year='+y+'&month='+m;
  return <select aria-label="Jump to month or full year" value={href(year,month)}
    onChange={event=>router.push(event.currentTarget.value)}
    className="min-h-10 min-w-0 text-sm font-semibold"
    style={{width:'auto',maxWidth:'min(75vw, 22rem)',borderRadius:'9999px',borderColor:'#F58426',backgroundColor:'#3b2516',color:'#ffac63',paddingBlock:'0.375rem'}}>
    {!periods.some(period=>period.year===year&&period.month===month)&&<option value={href(year,month)} disabled>Choose a release month</option>}
    {Array.from(new Set(periods.map(period=>period.year))).map(y=><optgroup key={y} label={String(y)}>
      {periods.filter(period=>period.year===y).map(period=>
        <option key={period.month} value={href(y,period.month)}>{period.month?labels[period.month-1]+' '+y:'Full Year '+y}</option>)}
    </optgroup>)}
  </select>;
}
