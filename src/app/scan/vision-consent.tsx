'use client';

import Image from 'next/image';
import {useRef,useState} from 'react';
import type {ScanLookup} from './live-lookup';
import {scanDeadline} from './live-scan-gate';
import {readScanJson} from './scan-http';
import {prepareVisionPhoto} from './local-camera';

type Offer={url:string;paid:boolean;answer:(allow:boolean)=>void};

export function useSmartScanVision(){
  const used=useRef(false);
  const [offer,setOffer]=useState<Offer|null>(null);
  const [checking,setChecking]=useState(false);
  async function tryVision(photo:File,catalog:ScanLookup|undefined,signal:AbortSignal){
    const paid=Boolean(catalog?.paidVisionToken);
    const token=catalog?.paidVisionToken??(catalog?.visionAvailable?catalog.verificationToken:undefined);
    if(!token||used.current||signal.aborted)return;
    // The captured JPEG is generated from canvas, without file metadata.
    const frame=photo.type==='image/jpeg'&&photo.size>0&&photo.size<=240*1024
      ?photo:await prepareVisionPhoto(photo,scanDeadline(signal,4000));
    if(signal.aborted)return;
    if(!frame)throw new Error('Could not prepare the photo for Gemini. Try a new photo or search by style code.');
    const url=URL.createObjectURL(frame);
    try{
      const approved=await new Promise<boolean>(resolve=>{
        const finish=(value:boolean)=>{signal.removeEventListener('abort',cancel);resolve(value);};
        const cancel=()=>finish(false);
        signal.addEventListener('abort',cancel,{once:true});
        setOffer({url,paid,answer:finish});
      });
      if(signal.aborted)return;
      used.current=true; // once per user-started session; never reset when returning from results
      if(!approved)return;
      setChecking(true);
      setOffer(null);
      const bytes=new Uint8Array(await frame.arrayBuffer());
      const parts:string[]=[];
      for(let i=0;i<bytes.length;i+=8192)parts.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
      if(signal.aborted)return;
      const response=await fetch('/api/smartscan/public/vision',{method:'POST',
        headers:{'Content-Type':'application/json'},signal:scanDeadline(signal,14_000),
        body:JSON.stringify({token,consent:paid?'us-adult-business-shoe-only-paid-v1':'us-adult-shoe-only-v1',frame:btoa(parts.join(''))}),
      });
      return await readScanJson<ScanLookup>(response,'Gemini identification');
    }finally{
      setChecking(false);
      URL.revokeObjectURL(url);
      setOffer(current=>current?.url===url?null:current);
    }
  }
  return {offer,checking,tryVision,reset:()=>{used.current=false;}};
}

export function SmartScanVisionConsent({offer}:{offer:Offer|null}){
  if(!offer)return null;
  return <section className="mx-auto max-w-sm rounded-xl bg-zinc-950 p-2 text-center text-white" aria-label="Optional Google Gemini scan">
    <Image unoptimized src={offer.url} width={96} height={72} alt="The exact frame proposed for sharing" className="mx-auto max-h-20 w-auto object-contain"/>
    {offer.paid?<p>This optional scan is for approved U.S. sellers age 18 or older using SmartScan for business.
      Send this one shoe crop to Google Gemini? SoldKicks does not save the frame. Under Google’s Paid Service terms,
      Google does not use it to improve products but may retain it briefly for safety and abuse prevention.
      Don’t send people, IDs, shipping labels, or other private details.</p>:<p>Send this one frame to Google Gemini to look for the sneaker? SoldKicks does not save the frame. Google may review it or use it to improve its services. Only share a shoe image with no people or private details.</p>}
    <p><a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer" className="underline">How Google uses the frame</a></p>
    <div className="flex flex-wrap justify-center gap-2">
      <button type="button" className="min-h-11" onClick={()=>offer.answer(true)}>I’m 18+. Send This Frame</button>
      <button type="button" className="min-h-11" onClick={()=>offer.answer(false)}>Keep It On My Device</button>
    </div>
  </section>;
}
