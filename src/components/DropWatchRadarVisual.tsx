'use client';

import Image from 'next/image';
import {useState} from 'react';

export default function DropWatchRadarVisual({photoUrl,name}:{photoUrl?:string;name:string}){
  const [loaded,setLoaded]=useState(false);
  const [failed,setFailed]=useState(false);
  const showingPhoto=Boolean(photoUrl&&loaded&&!failed);
  return <figure className="relative isolate aspect-[16/9] overflow-hidden rounded-lg border border-[#006BB6] bg-[#081c31]">
    {photoUrl&&!failed&&<Image src={photoUrl} unoptimized fill sizes="(min-width: 1280px) 33vw, (min-width: 640px) 50vw, 100vw"
      className={'object-contain '+(showingPhoto?'opacity-100':'opacity-0')} alt={showingPhoto?name:''}
      onLoad={()=>setLoaded(true)} onError={()=>setFailed(true)}/>}
    {!showingPhoto&&<>
      <svg viewBox="0 0 320 180" aria-hidden="true" focusable="false" className="absolute inset-0 size-full">
        <g fill="none" stroke="#205a82" strokeWidth="1">
          <circle cx="160" cy="86" r="24"/><circle cx="160" cy="86" r="43"/><circle cx="160" cy="86" r="63"/>
          <path d="M78 86h164M160 18v136"/>
        </g>
        <path d="M66 116c0-7 8-14 20-18l28-10 26-27c4-4 10-5 15-1l17 16 28 6 22-17 15 33c3 7 12 11 20 14 6 3 8 7 8 13v3H66z" fill="#103e64" stroke="#ffac63" strokeWidth="3" strokeLinejoin="round"/>
        <path d="M67 122h197M136 87l13 4m-2-14 14 5m1-10 14 7" fill="none" stroke="#ffac63" strokeWidth="2" strokeLinecap="round"/>
        <circle cx="239" cy="45" r="4" fill="#ffac63"/>
      </svg>
      <figcaption className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-between gap-x-2 bg-[#081c31]/95 px-2 py-1.5 text-xs text-blue-100">
        <span className="font-bold text-[#ffac63]">SoldKicks DropWatch™</span><span>Illustration, not product photo</span>
      </figcaption>
    </>}
  </figure>;
}
