'use client';

import {useState} from 'react';
import {appInstallUrl,copyAppLink,shareAppLink} from '@/lib/app-sharing';

export default function AppShare({showCopy=false,signature=false}:{showCopy?:boolean;signature?:boolean}){
  const [notice,setNotice]=useState('');
  const [manual,setManual]=useState(false);

  async function share(){
    const result=await shareAppLink(navigator);
    setManual(result==='manual');
    setNotice(result==='copied'?'App link copied.':result==='manual'?'Select the app link below to copy it.':'');
  }

  async function copy(){
    const result=await copyAppLink(navigator);
    setManual(result==='manual');
    setNotice(result==='copied'?'App link copied.':'Select the app link below to copy it.');
  }

  return <div className="min-w-0 space-y-2">
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={share} className={signature
        ?'inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#F58426] bg-[#F58426] px-3 py-2 text-sm font-bold text-[#111318] hover:bg-[#ffa653] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F58426]'
        :'button min-h-11 text-sm'}>
        {signature&&<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="17" height="17">
          <path d="M12 16V3m-4 4 4-4 4 4M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8"/>
        </svg>}
        Share SoldKicks App
      </button>
      {showCopy&&<button type="button" className="button min-h-11 text-sm" onClick={copy}>Copy App Link</button>}
    </div>
    <p role="status" className={notice?'text-sm':'sr-only'}>{notice}</p>
    {manual&&<input className="w-full max-w-sm" aria-label="SoldKicks app link" readOnly value={appInstallUrl}
      onFocus={event=>event.currentTarget.select()}/>}
  </div>;
}
