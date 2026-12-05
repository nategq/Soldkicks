'use client';

import {useRef,type ReactNode} from 'react';

export default function DropWatchDisclosure({calendarLink,children}:{calendarLink:ReactNode;children:ReactNode}){
  const panel=useRef<HTMLDetailsElement>(null);
  const toggle=useRef<HTMLElement>(null);

  function close(){
    const disclosure=panel.current;
    const summary=toggle.current;
    if(!disclosure||!summary)return;
    summary.focus({preventScroll:true});
    disclosure.open=false;
    const {top,bottom}=summary.getBoundingClientRect();
    if(top<96||bottom>window.innerHeight)summary.scrollIntoView({block:'start'});
  }

  return <details ref={panel} open className="group/dropwatch space-y-3">
    <summary ref={toggle} className="min-h-11 cursor-pointer list-none scroll-mt-32 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F58426] [&::-webkit-details-marker]:hidden">
      <h2 className="flex items-center justify-between gap-3">
        <span id="dropwatch-heading">
          <span className="mb-1 block text-xs font-black uppercase tracking-[0.17em] text-[#ffac63]">SoldKicks DropWatch™</span>
          Upcoming Drops
        </span>
        <span className="rounded-lg border border-[#006BB6] px-3 py-2 text-right text-xs font-bold text-blue-100">
          <span className="group-open/dropwatch:hidden">Show releases <span aria-hidden="true">▼</span></span>
          <span className="hidden group-open/dropwatch:inline">Collapse <span aria-hidden="true">▲</span></span>
        </span>
      </h2>
    </summary>
    <div className="space-y-3">
      <div className="flex justify-end">{calendarLink}</div>
      {children}
      <button type="button" onClick={close} className="button min-h-11 text-sm">Close DropWatch <span className="ml-1" aria-hidden="true">×</span></button>
    </div>
  </details>;
}
