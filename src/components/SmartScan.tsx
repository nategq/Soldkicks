'use client';

import Link from 'next/link';
import {useState,type ReactNode} from 'react';
import type {SmartScanResult} from '@/lib/smartscan';
import SharedScanner from '@/app/scan/scanner';

export default function SmartScan({onMatch,onManual,getVideoSource,studio=false,disabled=false,auctionAction}:{
  onMatch:(result:SmartScanResult,photo?:File)=>void;
  onManual:()=>void;
  getVideoSource?:()=>HTMLVideoElement|null|undefined;
  studio?:boolean;
  disabled?:boolean;
  auctionAction?:(match:SmartScanResult,close:()=>void)=>ReactNode;
}){
  const [releaseId,setReleaseId]=useState<string>();
  const [mode,setMode]=useState<'automatic'|'photo'>('automatic');
  const applyMatch=(match:SmartScanResult,photo?:File)=>{
    onMatch(match,photo);
    setReleaseId(match.releaseId);
  };
  return <section className="panel space-y-3">
    <h2>SoldKicks SmartScan™</h2>
    <p className="font-semibold">Scan. Identify. Discover.</p>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Footwear identification options">
      <button type="button" className="button min-h-11" aria-pressed={mode==='automatic'} disabled={disabled}
        onClick={()=>setMode('automatic')}>SmartScan™ — Automatic Scan</button>
      <button type="button" className="button min-h-11" aria-pressed={mode==='photo'} disabled={disabled}
        onClick={()=>setMode('photo')}>Take or Upload a Photo</button>
    </div>
    <SharedScanner key={mode} mode={mode} disabled={disabled} getVideoSource={mode==='automatic'?getVideoSource:undefined}
      submitContextActions={(match,photo,close)=><>
        <button type="button" className="button min-h-11" disabled={disabled} onClick={()=>{applyMatch(match,photo);close();}}>
          {studio?'Use for Live Queue':'Use for Listing'}
        </button>
        {auctionAction?.(match,close)}
      </>}/>
    <button type="button" disabled={disabled} onClick={()=>{setReleaseId(undefined);onManual();}}>Manual Entry</button>
    {releaseId&&<Link className="text-sm underline" href={'/releases/'+releaseId} target="_blank" rel="noreferrer">View the DropWatch release</Link>}
  </section>;
}
