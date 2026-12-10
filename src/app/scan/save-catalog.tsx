'use client';

import {useEffect,useRef,useState} from 'react';
import {clipEmbedding} from '@/lib/smartscan-local';
import {scanDeadline} from './live-scan-gate';
import {readScanJson} from './scan-http';

export function SaveScanToCatalog({photo,style,onIndexed}:{photo:File;style?:string;onIndexed:()=>void}){
  const [state,setState]=useState<'idle'|'embedding'|'saving'|'done'|'error'>('idle');
  const [message,setMessage]=useState('');
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  const pending=state==='embedding'||state==='saving';
  return <details className="rounded-xl border border-[#006BB6]/60 bg-zinc-950 p-3">
    <summary className="cursor-pointer font-semibold text-[#F58426]">Save to Catalog</summary>
    <form className="mt-2 grid gap-2" onSubmit={async event=>{
      event.preventDefault();
      if(active.current||state==='done')return;
      const controller=new AbortController();
      active.current=controller;
      const form=new FormData(event.currentTarget);
      setState('embedding');
      setMessage('Building the visual reference on this device…');
      try{
        // The previous live match may still be releasing the single local model.
        const signal=scanDeadline(controller.signal,25_000);
        let vector:number[]|undefined;
        const deadline=Date.now()+22_000;
        while(!vector&&!signal.aborted&&Date.now()<deadline){
          vector=await clipEmbedding(photo,signal,'center');
          if(!vector)await new Promise(resolve=>setTimeout(resolve,400));
        }
        if(!vector||signal.aborted)throw new Error('The on-device model isn’t ready. Try saving this frame again.');
        form.set('vector',JSON.stringify(vector));
        form.set('photo',photo);
        setState('saving');
        setMessage('Saving the verified reference…');
        const response=await fetch('/api/admin/smartscan-catalog',{method:'POST',body:form,signal:scanDeadline(controller.signal,12_000)});
        const result=await readScanJson<{style:string}>(response,'Saving the catalog reference');
        onIndexed();
        setState('done');
        setMessage(result.style+' is indexed. Choose Back to Scan to try it again.');
      }catch(error){
        if(!controller.signal.aborted){
          setState('error');
          setMessage(error instanceof Error?error.message:'Catalog save failed. You can try again.');
        }
      }finally{controller.abort();active.current=null;}
    }}>
      <p className="text-sm">This publishes the pictured shoe as a catalog reference, not a listing.</p>
      <label>Brand<input required name="brand" maxLength={64} disabled={pending||state==='done'}/></label>
      <label>Model<input required name="model" maxLength={100} disabled={pending||state==='done'}/></label>
      <label>SKU<input required name="style" defaultValue={style} maxLength={64} disabled={pending||state==='done'}/></label>
      <label><input type="checkbox" name="approved_reference" required disabled={pending||state==='done'}/> I verified the exact SKU and have permission to publish this shoe-only photo. It contains no people or private details.</label>
      <button className="primary min-h-11" disabled={pending||state==='done'} type="submit">Save and index shoe</button>
      {message&&<p role={state==='error'?'alert':'status'}>{message}</p>}
    </form>
  </details>;
}
