'use client';

import {useRouter} from 'next/navigation';

export default function DropWatchMonthSelect({base,year,month,minYear,maxYear,labels}:{
  base:string;year:number;month:number;minYear:number;maxYear:number;labels:readonly string[];
}){
  const router=useRouter();
  const href=(y:number,m:number)=>base+'?year='+y+'&month='+m;
  return <select aria-label="Jump to month or full year" value={href(year,month)}
    onChange={event=>router.push(event.currentTarget.value)}
    className="min-h-10 w-auto min-w-0 max-w-[75vw] rounded-full border border-[#F58426] bg-[#3b2516] px-3 py-1.5 text-sm font-semibold text-[#ffac63]">
    {[year,year-1,year+1].filter(y=>y>=minYear&&y<=maxYear).map(y=><optgroup key={y} label={String(y)}>
      <option value={href(y,0)}>Full Year {y}</option>
      {labels.map((label,index)=><option key={label} value={href(y,index+1)}>{label} {y}</option>)}
    </optgroup>)}
  </select>;
}
