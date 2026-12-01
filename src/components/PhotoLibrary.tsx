'use client';

import Image from 'next/image';
import {useEffect,useState} from 'react';
import {send} from '@/lib/market';
import type {LibraryPhoto} from '@/lib/listing-photos';

export default function PhotoLibrary({selected,onToggle,onHide,full,disabled}:{
  selected:LibraryPhoto[];
  onToggle:(photo:LibraryPhoto)=>void;
  onHide:(path:string)=>void;
  full:boolean;
  disabled:boolean;
}){
  const [photos,setPhotos]=useState<LibraryPhoto[]|null>(null);
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  const [hiding,setHiding]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      try{
        const response=await fetch('/api/photos',{cache:'no-store',signal:controller.signal});
        const data=await response.json();
        if(!response.ok)throw new Error(data.error||'Could not load your photo library.');
        if(!controller.signal.aborted)setPhotos(data);
      }catch(reason){
        if(!controller.signal.aborted)setError((reason as Error).message);
      }
    }
    void load();
    return ()=>controller.abort();
  },[attempt]);

  async function hide(path:string){
    if(!window.confirm('Hide this photo from My Photo Library?'))return;
    setError('');
    setHiding(path);
    try{
      await send('photos',{path},'DELETE');
      setPhotos(current=>current?.filter(photo=>photo.path!==path)??null);
      onHide(path);
    }catch(reason){setError((reason as Error).message);}
    finally{setHiding('');}
  }

  return <section aria-label="My Photo Library" className="space-y-2 sm:col-span-2">
    {error&&<p role="alert">{error}</p>}
    {!photos&&(error?<button type="button" onClick={()=>{setError('');setAttempt(current=>current+1);}}>Retry</button>:<p role="status">Loading photos…</p>)}
    {photos?.length===0&&<p>No photos in your library yet. Uploaded sneaker photos appear here.</p>}
    {photos&&photos.length>0&&<ul className="grid max-h-96 grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-4">
      {photos.map((photo,index)=>{
        const chosen=selected.some(item=>item.path===photo.path);
        return <li key={photo.path} className="min-w-0 space-y-1">
          <button type="button" aria-label={'Select library photo '+(index+1)} aria-pressed={chosen}
            disabled={disabled||Boolean(hiding)||(!chosen&&full)} onClick={()=>onToggle(photo)}
            className={'w-full '+(chosen?'primary':'')}>
            <Image unoptimized src={photo.url} width={160} height={160} alt="" className="aspect-square w-full rounded object-cover"/>
            {chosen?'Selected':'Select'}
          </button>
          <button type="button" aria-label={'Hide library photo '+(index+1)} disabled={disabled||Boolean(hiding)} onClick={()=>void hide(photo.path)}>
            {hiding===photo.path?'Hiding…':'Hide'}
          </button>
        </li>;
      })}
    </ul>}
  </section>;
}
