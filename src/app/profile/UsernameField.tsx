'use client';

import {useId,useState} from 'react';
import {browserDb} from '@/lib/browser';
import {validDisplayName} from '@/lib/display-name';

const first = ['Uptown','Fresh','Retro','City','Skyline','Midnight','Court','Metro','Brooklyn','Lace'];
const last = ['Soles','Kicks','Runner','Collector','HighTops','Laces','Strider','Sneaks','Stepper','Flight'];

export default function UsernameField({initialName='',signup=false}:{initialName?:string;signup?:boolean}) {
  const helpId=useId();
  const [value,setValue]=useState(validDisplayName(initialName)?initialName:'');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');

  async function suggest() {
    setBusy(true);
    setMessage('');
    try {
      const client=browserDb();
      for(let attempt=0;attempt<5;attempt++) {
        const [a,b,c]=crypto.getRandomValues(new Uint32Array(3));
        const candidate=first[a%first.length]+last[b%last.length]+(10+c%90);
        if(candidate===value) continue;
        const {data,error}=await client.from('marketplace_profiles').select('username')
          .ilike('username',candidate).limit(1);
        if(error) throw error;
        if(data.length) continue;
        setValue(candidate);
        setMessage('Suggested '+candidate+'. You can edit it.');
        return;
      }
      setMessage('Try another suggestion or enter your own name.');
    } catch {
      setMessage('Suggestions are temporarily unavailable. You can still enter a name.');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <label>Public display name<input name="username" required minLength={3} maxLength={24}
      pattern="[A-Za-z0-9_]{3,24}" autoCapitalize="none" spellCheck={false}
      value={value} readOnly={busy} aria-describedby={helpId}
      onChange={event=>{setValue(event.target.value);setMessage('');}}/></label>
    <p id={helpId} className="muted text-sm">Use 3–24 letters, numbers, or underscores. {signup&&"This name appears in chat; your login email stays private."}</p>
    <button type="button" onClick={suggest} disabled={busy}>{busy?'Finding a name…':'Suggest a name'}</button>
    <span role="status" className={message?'text-sm':'sr-only'}>{message}</span>
  </>;
}
