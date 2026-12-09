'use client';

import Link from 'next/link';
import {useState} from 'react';

export default function ShowBookmark({id,signedIn,saved,email,manage=false}:{
  id:string;signedIn:boolean;saved:boolean;email:boolean;manage?:boolean;
}){
  const [bookmark,setBookmark]=useState({saved,email});
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  async function update(intent:'follow'|'email'|'app'|'remove'){
    setBusy(true);setStatus('');
    try{
      const response=await fetch('/api/live-shows',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'bookmark',id,intent})});
      const result=await response.json() as {ok?:boolean;error?:string};
      if(!response.ok||result.ok!==true)throw new Error(result.error||'Could not save your preference.');
      setBookmark(previous=>({saved:intent==='app'?previous.saved:intent!=='remove',email:intent==='email'}));
      setStatus(intent==='remove'?'Bookmark removed.':intent==='app'?'Email turned off.':intent==='email'?'Email alert enabled.':'In-app alert saved.');
    }catch(error){setStatus(error instanceof Error?error.message:'Could not save your preference.');}
    finally{setBusy(false);}
  }
  if(!signedIn)return <Link href="/login" className="button min-h-11">Sign in to Notify Me</Link>;
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      {!bookmark.saved&&!manage&&<button type="button" className="button min-h-11" disabled={busy} onClick={()=>void update('follow')}>Notify Me</button>}
      {bookmark.saved&&<><span className="muted text-xs">{bookmark.email?'In-app + email':'In-app alert saved'}</span>
        {(!manage||bookmark.email)&&<button type="button" className="button min-h-11" disabled={busy} onClick={()=>void update(bookmark.email?'app':'email')}>{bookmark.email?'Turn off email':'Also email me'}</button>}
        <button type="button" className="button min-h-11" disabled={busy} onClick={()=>void update('remove')}>Remove bookmark</button>
      </>}
    </div>
    {status&&<p className="text-xs" role="status">{status}</p>}
  </div>;
}
