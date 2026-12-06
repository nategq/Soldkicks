'use client';

import {useState} from 'react';
import Image from 'next/image';

export default function ListingPhotoGallery({photos,title}:{photos:readonly string[];title:string}){
  const [chosen,setChosen]=useState<string|null>(null);
  const [failed,setFailed]=useState<readonly string[]>([]);
  const available=Array.from(new Set(photos)).filter(url=>url&&!failed.includes(url));
  const active=chosen&&available.includes(chosen)?chosen:available[0];
  const fail=(url:string)=>setFailed(current=>current.includes(url)?current:[...current,url]);
  return <div className="space-y-2 bg-zinc-950" aria-label="Listing photos">
    <div className="relative grid aspect-square w-full place-items-center overflow-hidden">
      {active?<a href={active} target="_blank" rel="noreferrer" aria-label={'Open full-size photo of '+title} className="absolute inset-0">
        <Image unoptimized fill sizes="(max-width: 640px) 100vw, 640px" src={active} alt={title+' · photo '+(photos.indexOf(active)+1)}
          className="object-contain" onError={()=>fail(active)}/>
      </a>:<p className="muted text-sm">Listing photo unavailable</p>}
    </div>
    {available.length>1&&<div className="grid grid-cols-4 gap-1 p-2 sm:grid-cols-8" role="group" aria-label="Choose a listing photo">
      {available.map((url,index)=><button key={url} type="button" title={'Photo '+(index+1)}
        aria-label={'View photo '+(index+1)} aria-pressed={url===active} onClick={()=>setChosen(url)}
        className={'relative aspect-square !min-h-0 overflow-hidden !p-0 '+(url===active?'border-[#F58426]':'border-zinc-700')}>
        <Image unoptimized fill sizes="80px" src={url} alt="" className="object-cover" onError={()=>fail(url)}/>
      </button>)}
    </div>}
  </div>;
}
