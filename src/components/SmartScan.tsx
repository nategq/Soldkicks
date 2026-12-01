'use client';

import {useState,useId,useRef} from 'react';
import {send} from '@/lib/market';
import {maxScanImageBytes,scanImageTypes,type SmartScanResult} from '@/lib/smartscan';

const methods=[['barcode','Barcode / QR Scan'],['vision','AI Sneaker Recognition'],['label','Box Label OCR'],['manual','Manual Entry']] as const;
type Method=(typeof methods)[number][0];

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
  const [method,setMethod]=useState<Method|null>(studio?'vision':null);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const fileId=useId();
  const camera=useRef<HTMLInputElement>(null);
  async function scan(getFile:()=>File|Promise<File>,selected=method){
    const method=selected;
    if(!method||method==='manual'||busy||disabled) return;
    setBusy(true);
    setNote('Scanning…');
    let sneakerPhoto:File|undefined;
    try{
      const file=await getFile();
      if(!scanImageTypes.some(type=>type===file.type)||file.size>8*1024*1024) throw new Error('Choose a JPG, PNG, or WebP image up to 8 MB.');
      if(method==='vision') sneakerPhoto=file;
      let payload:object;
      if(method==='barcode'){
        const {BrowserMultiFormatReader}=await import('@zxing/browser');
        const url=URL.createObjectURL(file);
        let code:string;
        try{
          code=(await new BrowserMultiFormatReader().decodeFromImageUrl(url)).getText();
        }catch{throw new Error('No barcode or QR code was read. Try a closer, sharper photo.');}
        finally{URL.revokeObjectURL(url);}
        payload={code,image:await visionImage(file)};
      }else if(method==='label'){
        const {createWorker}=await import('tesseract.js');
        const worker=await createWorker('eng');
        try{
          const {data}=await worker.recognize(file);
          const label=data.text.trim().slice(0,3000);
          payload={...(label?{label}:{}),image:await visionImage(file)};
        }finally{await worker.terminate();}
      }else{
        payload={image:await visionImage(file)};
      }
      const {result,message}=await send('smartscan',payload) as {result:SmartScanResult|null;message?:string};
      if(result){
        onMatch(result,sneakerPhoto);
        setNote(result.source==='catalog'?'Catalog match. Review the detected details below.':
          result.source==='label'?'Style code read from the box. Review it and fill in the remaining details.':
            'AI suggested a match. Review the detected details below.');
      }else{
        if(studio) onManual(sneakerPhoto);
        setNote(message??'No match found. Enter the details manually.');
      }
    }catch(error){
      if(studio) onManual(sneakerPhoto);
      setNote(error instanceof Error?error.message:'Scan failed. Try again or enter the details manually.');
    }finally{setBusy(false);}
  }

  return <section className="panel space-y-3">
    <h2>{studio?'SmartScan™ — Scan & Pin Sneaker':'SoldKicks SmartScan™'}</h2>
    <div className="flex flex-wrap gap-2" role="group" aria-label="SmartScan method">
      {methods.map(([value,label])=><button key={value} type="button" aria-pressed={method===value} disabled={busy||disabled}
        onClick={()=>{setMethod(value);setNote('');if(value==='manual')onManual();else if(!studio)camera.current?.click();}}>{label}</button>)}
    </div>
    <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void scan(()=>file);}}/>
    {method&&method!=='manual'&&<div className="flex flex-wrap items-end gap-3">
      {!studio&&<button type="button" disabled={busy||disabled} onClick={()=>camera.current?.click()}>Open camera</button>}
      <label htmlFor={fileId}>Upload existing photo: {method==='barcode'?'Barcode or QR photo':method==='label'?'Box label photo':'Sneaker photo'}
        <input id={fileId} type="file" accept={scanImageTypes.join(',')} disabled={busy||disabled} onChange={event=>{
          const file=event.currentTarget.files?.[0];
          event.currentTarget.value='';
          if(file) void scan(()=>file);
        }}/>
      </label>
      {snapshot&&<button type="button" disabled={busy||disabled} onClick={()=>void scan(snapshot)}>Capture from live camera</button>}
    </div>}
    <p role="status">{note}</p>
  </section>;
}
