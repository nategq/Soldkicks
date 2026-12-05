'use client';

import {useState} from 'react';
import {appInstallUrl,copyAppLink,shareAppLink} from '@/lib/app-sharing';

export default function AppShare({showCopy=false}:{showCopy?:boolean}){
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
      <button type="button" className="button min-h-11 text-sm" onClick={share}>Share SoldKicks App</button>
      {showCopy&&<button type="button" className="button min-h-11 text-sm" onClick={copy}>Copy App Link</button>}
    </div>
    <p role="status" className={notice?'text-sm':'sr-only'}>{notice}</p>
    {manual&&<input className="w-full max-w-sm" aria-label="SoldKicks app link" readOnly value={appInstallUrl}
      onFocus={event=>event.currentTarget.select()}/>}
  </div>;
}
