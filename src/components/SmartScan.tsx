'use client';

import Link from 'next/link';
import {useState,useId,useRef} from 'react';
import {send} from '@/lib/market';
import {clipEmbedding} from '@/lib/smartscan-local';
import {maxScanImageBytes,scanImageTypes,type SmartScanResult} from '@/lib/smartscan';
import SharedScanner from '@/app/scan/scanner';

async function visionImage(file:File){
  const bitmap=await createImageBitmap(file);
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));
  canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  try{
    const context=canvas.getContext('2d');
    if(!context) throw new Error('This browser could not prepare the image.');
    context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const encoded=canvas.toDataURL('image/jpeg',.8).split(',')[1];
    if(!encoded||encoded.length>Math.ceil(maxScanImageBytes/3)*4) throw new Error('Choose a smaller image.');
    return {mimeType:'image/jpeg',data:encoded};
  }finally{bitmap.close();}
}

export default function SmartScan({onMatch,onManual,snapshot,studio=false,disabled=false}:{
  onMatch:(result:SmartScanResult,photo?:File)=>void;
  onManual:(photo?:File)=>void;
  snapshot?:()=>Promise<File>;
  studio?:boolean;
  disabled?:boolean;
}){
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const [releaseId,setReleaseId]=useState<string>();
  const fileId=useId();
  const running=useRef(false);
  async function scan(getFile:()=>File|Promise<File>):Promise<boolean>{
    if(running.current||disabled) return false;
    running.current=true;
    setBusy(true);
    setReleaseId(undefined);
    setNote('Scanning…');
    let sneakerPhoto:File|undefined;
    try{
      const file=await getFile();
      if(!scanImageTypes.some(type=>type===file.type)||file.size>8*1024*1024) throw new Error('Choose a JPG, PNG, or WebP image up to 8 MB.');
      let code:string|undefined;
      let label:string|undefined;
      const image=await visionImage(file);
      try{
        const {BrowserMultiFormatReader}=await import('@zxing/browser');
        const url=URL.createObjectURL(file);
        try{code=(await new BrowserMultiFormatReader().decodeFromImageUrl(url)).getText().trim().slice(0,2048)||undefined;}
        finally{URL.revokeObjectURL(url);}
      }catch{/* A sneaker photo may not contain a barcode. */}
      try{
        const {createWorker}=await import('tesseract.js');
        const worker=await createWorker('eng');
        try{label=(await worker.recognize(file)).data.text.trim().slice(0,3000)||undefined;}
        finally{await worker.terminate();}
      }catch{/* Continue with visual recognition if text reading fails. */}
      const looksLikeLabel=!!code||!!(label&&/\b(?:UPC|EAN|SKU|STYLE|US\s*SIZE)\b/i.test(label));
      if(!looksLikeLabel) sneakerPhoto=file;
      const embedding=looksLikeLabel?undefined:await clipEmbedding(file);
      const payload={code,label,image,embedding};
      const {result,message}=await send('smartscan',payload) as {result:SmartScanResult|null;message?:string};
      if(result){
        onMatch({...result,embedding},sneakerPhoto);
        setReleaseId(result.releaseId);
        setNote('Scan complete. Review and confirm the detected details below.');
        return true;
      }else{
        if(studio) onManual(sneakerPhoto);
        setNote(message||'No match found. Try another photo or enter the details manually.');
      }
    }catch(error){
      if(studio) onManual(sneakerPhoto);
      setNote(error instanceof Error?error.message:'Scan could not be completed.');
    }finally{running.current=false;setBusy(false);}
    return false;
  }

  return <section className="panel space-y-3">
    <h2>{studio?'SmartScan™ — Scan & Pin Sneaker':'SoldKicks SmartScan™'}</h2>
    {!studio&&<p className="font-semibold">Scan. Identify. Discover.</p>}
    <p className="muted">Point your camera at a sneaker, barcode, QR code or box label. SmartScan automatically looks for product details to help fill out your listing. Review all suggested details before publishing.</p>
    <div className="flex flex-wrap items-center gap-3">
      {studio&&snapshot&&<button className="button primary" type="button" disabled={busy||disabled} onClick={()=>void scan(snapshot)}>{busy?'Scanning…':'Scan Item'}</button>}
      <input id={fileId} type="file" accept={scanImageTypes.join(',')} className="hidden" disabled={busy||disabled} onChange={event=>{
        const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void scan(()=>file);
      }}/>
      <button type="button" disabled={busy||disabled} onClick={()=>document.getElementById(fileId)?.click()}>Upload a Photo</button>
      <button type="button" disabled={busy||disabled} onClick={()=>{setNote('');setReleaseId(undefined);onManual();}}>Manual Entry</button>
    </div>
    {!studio&&<SharedScanner disabled={busy||disabled} onDraftMatch={(match,photo)=>{
      onMatch(match,photo);
      setReleaseId(match.releaseId);
    }}/>}
    <p role="status">{note}</p>
    {releaseId&&<Link className="text-sm underline" href={'/releases/'+releaseId} target="_blank" rel="noreferrer">View the DropWatch release</Link>}
  </section>;
}
