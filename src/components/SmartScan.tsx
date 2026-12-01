'use client';

import {useState,useId,useRef,useEffect} from 'react';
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
  const video=useRef<HTMLVideoElement>(null);
  const [live,setLive]=useState(false);
  useEffect(()=>{
    if(!live||studio||disabled)return;
    let cancelled=false;
    let controls:{stop:()=>void}|undefined;
    let stream:MediaStream|undefined;
    async function start(){
      try{
        const {BrowserMultiFormatReader}=await import('@zxing/browser');
        if(cancelled)return;
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
        if(cancelled){stream.getTracks().forEach(t=>t.stop());return;}
        let found=false;
        controls=await new BrowserMultiFormatReader().decodeFromStream(stream,video.current!, (result,_error,scanner)=>{
          if(!result||cancelled||found)return;
          found=true;scanner.stop();setLive(false);setBusy(true);setNote('Looking up barcode…');
          void (async()=>{try{const response=await send('smartscan',{code:result.getText()}) as {result:SmartScanResult|null;message?:string};if(response.result){onMatch(response.result);setNote('Match found. Review the details below.');}else setNote(response.message??'No catalog match. Try box label or AI recognition.');}catch{setNote('Lookup failed. Try again.');}finally{setBusy(false);}})();
        });
        if(cancelled)controls.stop();
      }catch{if(!cancelled){setNote('Camera unavailable. Allow camera access or upload a photo.');setLive(false);}}
    }
    void start();return()=>{cancelled=true;controls?.stop();stream?.getTracks().forEach(t=>t.stop());};
  },[live,studio,disabled,onMatch]);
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
        onClick={()=>{setMethod(value);setNote('');setLive(false);if(value==='manual')onManual();else if(!studio){if(value==='barcode')setLive(true);else camera.current?.click();}}}>{label}</button>)}
    </div>
    {live&&<div className="space-y-2"><video ref={video} autoPlay muted playsInline className="w-full rounded-lg"/><p>Align the barcode or QR code inside the camera view.</p><button type="button" onClick={()=>setLive(false)}>Close scanner</button></div>}
    <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void scan(()=>file);}}/>
    {method&&method!=='manual'&&<div className="flex flex-wrap items-end gap-3">
      {!studio&&<button type="button" disabled={busy||disabled} onClick={()=>method==='barcode'?setLive(true):camera.current?.click()}>Open camera</button>}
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
