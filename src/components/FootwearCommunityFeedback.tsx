'use client';

import Link from 'next/link';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {browserDb} from '@/lib/browser';

const voteOptions={cop:'Cop 🔥',drop:'Drop ❄️'} as const;
const fitOptions={small:'Size Half Up',true:'Runs True to Size',large:'Size Half Down'} as const;
type VoteChoice=keyof typeof voteOptions;
type FitChoice=keyof typeof fitOptions;
type Snapshot={
  vote:(Record<VoteChoice,number>&{mine:VoteChoice|null})|null;
  signedIn:boolean;mayPost:boolean;
  fit?:Record<FitChoice,number>&{mine:FitChoice|null;myNoteStatus:'none'|'pending'|'approved'|'rejected'|null};
  notes?:string[];fitTopic:string|null;
};
type Act={action:'vote';choice:VoteChoice}|{action:'fit';choice:FitChoice;note?:string}|{action:'remove-note'};

export default function FootwearCommunityFeedback({id,kind,compact=false}:{id:string;kind:'release'|'catalog'|'reported';compact?:boolean}){
  const mount=useRef<HTMLDivElement>(null);
  const [visible,setVisible]=useState(!compact);
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [gone,setGone]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [fitChoice,setFitChoice]=useState<FitChoice|null>(null);
  const [note,setNote]=useState('');
  const generation=useRef(0);
  const requestUrl='/api/footwear-community?'+new URLSearchParams({kind,id,...(compact?{compact:'1'}:{})});
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    const current=++generation.current;
    const response=await fetch(requestUrl,{cache:'no-store',signal});
    if(signal?.aborted||current!==generation.current)return;
    if(response.status===404){setGone(true);return;}
    if(!response.ok)throw new Error('Could not load feedback');
    const data=await response.json() as Snapshot;
    if(!signal?.aborted&&current===generation.current)setSnapshot(data);
  },[requestUrl]);
  useEffect(()=>{
    if(!compact)return;
    if(typeof IntersectionObserver==='undefined'){
      const timer=window.setTimeout(()=>setVisible(true),0);
      return ()=>window.clearTimeout(timer);
    }
    const node=mount.current;
    if(!node)return;
    const observer=new IntersectionObserver(([entry])=>setVisible(entry.isIntersecting),{rootMargin:'80px'});
    observer.observe(node);
    return ()=>observer.disconnect();
  },[compact]);
  const fitTopic=snapshot?.fitTopic??null;
  useEffect(()=>{
    if(!visible||gone)return;
    const abort=new AbortController();
    let timer:number|undefined;
    const schedule=()=>{
      if(document.hidden||abort.signal.aborted)return;
      window.clearTimeout(timer);
      timer=window.setTimeout(()=>void refresh(abort.signal).catch(()=>{
        if(!abort.signal.aborted)setMessage('Could not load community feedback. Try reopening this page.');
      }),200);
    };
    schedule();
    const client=browserDb();
    const topics=[...new Set([kind==='release'||kind==='reported'?kind+':'+id:null,fitTopic].filter((x):x is string=>x!==null))];
    const channels=topics.map(topic=>client.channel('footwear-feedback:'+topic+':'+crypto.randomUUID())
      .on('postgres_changes',{event:'*',schema:'public',table:'footwear_community_revisions',filter:'topic=eq.'+topic},schedule)
      .subscribe(status=>{if(status==='SUBSCRIBED')schedule();}));
    const retry=window.setInterval(schedule,60_000); // Visible-only fallback if Realtime is interrupted.
    document.addEventListener('visibilitychange',schedule);
    return ()=>{
      abort.abort();window.clearTimeout(timer);window.clearInterval(retry);
      document.removeEventListener('visibilitychange',schedule);
      channels.forEach(channel=>void client.removeChannel(channel));
    };
  },[visible,gone,kind,id,fitTopic,refresh]);

  async function act(action:Act){
    if(busy||!snapshot?.mayPost)return;
    setBusy(true);setMessage('');
    try{
      const response=await fetch('/api/footwear-community',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({kind,id,...action})});
      const result=await response.json() as {error?:string};
      if(!response.ok){setMessage(result.error??'Could not save.');return;}
      if(action.action==='fit'&&action.note){setNote('');setMessage('Saved. New or edited notes are reviewed before they appear.');}
      else setMessage(action.action==='remove-note'?'Note removed.':'Saved.');
      await refresh();
    }catch{setMessage('Could not refresh community feedback.');}
    finally{setBusy(false);}
  }
  const selected=fitChoice??snapshot?.fit?.mine??null;
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(selected)void act({action:'fit',choice:selected,note:note.trim()||undefined});
  }
  if(gone&&!compact)return null;
  const button='button min-h-10 min-w-0 px-1 text-xs text-center whitespace-normal';
  return <div ref={mount} id={compact?undefined:'community-fit'} className={compact?'px-2 pb-2 sm:px-3':'panel space-y-3'} aria-label={compact?'Cop or Drop':'Footwear community feedback'}>
    {!compact&&<h2>Community fit & sizing</h2>}
    {snapshot?.vote&&<div className="grid grid-cols-2 gap-1.5" aria-label="Cop or Drop voting">
      {(Object.keys(voteOptions) as VoteChoice[]).map(choice=>snapshot?.mayPost?
        <button key={choice} type="button" className={button} aria-pressed={snapshot.vote?.mine===choice}
          disabled={busy} onClick={()=>void act({action:'vote',choice})}>{voteOptions[choice]} · {snapshot.vote?.[choice]??0}</button>:
        !snapshot.signedIn?<Link key={choice} href="/login" title="Log in to vote" className={button}>{voteOptions[choice]} · {snapshot.vote?.[choice]??0}</Link>:
        <span key={choice} className="px-2 py-1 text-xs">{voteOptions[choice]} · {snapshot.vote?.[choice]??0}</span>)}
    </div>}
    {compact&&kind==='release'&&<Link href={'/releases/'+id+'#community-fit'} className="inline-flex min-h-9 items-center text-xs underline underline-offset-2">Fit &amp; sizing</Link>}
    {!compact&&snapshot?.fit&&<>
      <p className="text-sm muted">Member opinions, not a size guarantee.</p>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
        {(Object.keys(fitOptions) as FitChoice[]).map(fit=><li key={fit}>{fitOptions[fit]} · {snapshot.fit?.[fit]??0}</li>)}
      </ul>
      {snapshot.notes&&snapshot.notes.length>0&&<ul aria-label="Reviewed fit notes" className="space-y-1 text-sm">
        {snapshot.notes.map((value,index)=><li className="break-words" key={index}>{value}</li>)}
      </ul>}
      {snapshot.mayPost?<form onSubmit={submit} className="space-y-2">
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-1 text-sm">How did they fit?</legend>
          {(Object.keys(fitOptions) as FitChoice[]).map(fit=><label key={fit} className="button min-h-10">
            <input type="radio" name={kind+'-'+id+'-fit'} checked={selected===fit} onChange={()=>setFitChoice(fit)}/> {fitOptions[fit]}
          </label>)}
        </fieldset>
        <label className="block text-sm">Short fit note (optional, reviewed before posting)
          <textarea className="block w-full" rows={2} maxLength={160} value={note} onChange={event=>setNote(event.target.value)}/>
        </label>
        <div className="flex flex-wrap gap-2">
          <button className="button min-h-10" disabled={!selected||busy}>Save fit feedback</button>
          {snapshot.fit.myNoteStatus&&snapshot.fit.myNoteStatus!=='none'&&<button type="button" className="button min-h-10" disabled={busy} onClick={()=>void act({action:'remove-note'})}>Remove my note</button>}
        </div>
        {snapshot.fit.myNoteStatus==='pending'&&<p className="text-sm muted">Your note is awaiting review.</p>}
        {snapshot.fit.myNoteStatus==='rejected'&&<p className="text-sm muted">Your note isn’t published. You can replace or remove it.</p>}
      </form>:!snapshot.signedIn?<Link href="/login" className="underline">Log in to share fit feedback</Link>:null}
    </>}
    {compact&&!snapshot&&<div className="grid grid-cols-2 gap-1.5" aria-label="Cop or Drop voting">
      {(Object.keys(voteOptions) as VoteChoice[]).map(choice=><button key={choice} type="button" className={button} disabled title={gone||message?'Voting temporarily unavailable':'Loading voting'}>{voteOptions[choice]} · —</button>)}
    </div>}
    {compact&&gone&&<p className="text-xs muted">Voting temporarily unavailable.</p>}
    {!compact&&!snapshot&&!message&&<p className="text-xs muted">Loading fit feedback…</p>}
    {message&&<p role="status" className="text-xs muted">{message}</p>}
  </div>;
}
