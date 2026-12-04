'use client';

import Link from 'next/link';
import {useEffect,useState} from 'react';

export type DropNotice={listingId:string;message:string;href:string;publishedAt:string;endsAt:string};

function isDropNotice(value:unknown):value is DropNotice{
  if(typeof value!=='object'||!value)return false;
  const row=value as Record<string,unknown>;
  return typeof row.listingId==='string'&&typeof row.message==='string'&&
    typeof row.publishedAt==='string'&&typeof row.endsAt==='string'&&typeof row.href==='string'&&
    /^\/(?:sellers\/[a-f0-9-]{36}|@[A-Za-z0-9_]{3,38})\?listing=[a-f0-9-]{36}$/i.test(row.href);
}

export default function StorefrontDropInbox({initial}:{initial:DropNotice[]}){
  const [items,setItems]=useState(initial);
  useEffect(()=>{
    const controller=new AbortController();
    let pending=false;
    async function refresh(){
      if(document.visibilityState!=='visible'||pending||controller.signal.aborted)return;
      pending=true;
      try{
        const reply=await fetch('/api/storefront-drop-notifications',{signal:controller.signal,cache:'no-store'});
        if(!reply.ok)return;
        const result:unknown=await reply.json();
        if(!controller.signal.aborted&&result&&typeof result==='object'&&'items' in result&&Array.isArray(result.items))
          setItems(result.items.filter(isDropNotice));
      }catch{/* Keep the last private inbox when a refresh is interrupted. */}
      finally{pending=false;}
    }
    const timer=window.setInterval(refresh,15000);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{controller.abort();window.clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
  },[]);
  const [latest,...history]=items.filter(isDropNotice);
  if(!latest)return null;
  return <section aria-label="Scheduled drop notifications" className="panel space-y-2 border-sky-900">
    <h2 className="text-base font-bold">Drop notifications</h2>
    <div role="status" className="space-y-1">
      <p className="font-semibold">{latest.message}</p>
      <Link className="inline-flex min-h-11 items-center underline text-sky-300 hover:text-orange-300"
        href={latest.href}>View your bid listing</Link>
    </div>
    {!!history.length&&<details className="text-sm">
      <summary className="min-h-11 cursor-pointer py-2">Earlier drop notifications</summary>
      <ul className="space-y-2">{history.map(notice=><li key={notice.listingId}>
        <p>{notice.message}</p><Link className="underline" href={notice.href}>View bid listing</Link>
      </li>)}</ul>
    </details>}
  </section>;
}
