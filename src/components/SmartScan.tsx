'use client';

import Link from 'next/link';
import {useState,useId,useRef,useEffect} from 'react';
import {send} from '@/lib/market';
import {maxScanImageBytes,scanImageTypes,type SmartScanResult} from '@/lib/smartscan';


// Load the quantized vision-only model lazily, with one inference at a time.
let clipLoader:Promise<{run:(file:File)=>Promise<number[]>}>|undefined;
async function clipEmbedding(file:File):Promise<number[]|undefined>{
  try{
    if(!clipLoader)clipLoader=(async()=>{
      const {CLIPVisionModelWithProjection,AutoProcessor,RawImage,env}=await import('@huggingface/transformers');
      env.allowLocalModels=false;
      env.backends.onnx.wasm!.numThreads=1;
      const model=await CLIPVisionModelWithProjection.from_pretrained('Xenova/clip-vit-base-patch32',{dtype:'q8',device:'wasm'});
      const processor=await AutoProcessor.from_pretrained('Xenova/clip-vit-base-patch32');
      return {run:async(file:File)=>{
        const url=URL.createObjectURL(file);
        try{
          const image=await RawImage.fromURL(url);
          const inputs=await processor(image);
          const output=await model(inputs);
          return Array.from(output.image_embeds.data as Float32Array);
        }finally{URL.revokeObjectURL(url);}
      }};
    })();
    const vector=await (await clipLoader).run(file);
    return vector.length===512&&vector.every(Number.isFinite)?vector:undefined;
  }catch{clipLoader=undefined;return undefined;}
}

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
  const video=useRef<HTMLVideoElement>(null);
  const stream=useRef<MediaStream|null>(null);
  const generation=useRef(0);
  const running=useRef(false);
  const [live,setLive]=useState(false);
  function closeCamera(){
    generation.current++;
    stream.current?.getTracks().forEach(track=>track.stop());
    stream.current=null;
    setLive(false);
  }
  useEffect(()=>()=>{generation.current++;stream.current?.getTracks().forEach(track=>track.stop());stream.current=null;},[]);
  useEffect(()=>{
    if(!disabled)return;
    generation.current++;
    stream.current?.getTracks().forEach(track=>track.stop());
    stream.current=null;
  },[disabled]);
  function frameCanvas(preview:HTMLVideoElement){
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,1024/Math.max(preview.videoWidth,preview.videoHeight));
    canvas.width=Math.round(preview.videoWidth*scale);canvas.height=Math.round(preview.videoHeight*scale);
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Camera frame unavailable');
    ctx.drawImage(preview,0,0,canvas.width,canvas.height);return canvas;
  }
  async function captureFrame(preview:HTMLVideoElement){
    const blob=await new Promise<Blob|null>(resolve=>frameCanvas(preview).toBlob(resolve,'image/jpeg',.8));
    if(!blob)throw new Error('Camera capture failed');
    return new File([blob],'smartscan.jpg',{type:'image/jpeg'});
  }
  async function scanNow(){
    if(running.current||disabled)return;
    running.current=true;setBusy(true);setReleaseId(undefined);setNote('Capturing & analyzing sneaker...');
    const session=generation.current;
    let captured:File|undefined;
    try{
      const preview=video.current;
      if(!preview||!preview.videoWidth||preview.readyState<2)throw new Error('Camera is not ready. Wait for the preview and try again.');
      const canvas=frameCanvas(preview);
      const encoded=canvas.toDataURL('image/jpeg',.8).split(',')[1];
      canvas.width=0;canvas.height=0;
      if(!encoded)throw new Error('Camera frame capture failed.');
      captured=new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],'smartscan.jpg',{type:'image/jpeg'});
      const response=await fetch('/api/smartscan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({image:{mimeType:'image/jpeg',data:encoded}}),signal:AbortSignal.timeout(45000)});
      const raw=await response.text();
      let data:{result?:SmartScanResult;error?:string;message?:string};
      try{data=JSON.parse(raw);}catch{throw new Error('HTTP '+response.status+': Invalid recognition response');}
      if(!response.ok)throw new Error('HTTP '+response.status+': '+(data.error||response.statusText));
      if(session!==generation.current)return;
      if(data.result){
        closeCamera();onMatch(data.result,captured);setReleaseId(data.result.releaseId);
        setNote('Scan complete. Review and confirm the detected details below.');
      }else {onManual(captured);setNote((data.message||'No sneaker match found.')+' Captured photo retained.');}
    }catch(error){if(session===generation.current){if(captured)onManual(captured);setNote((error instanceof Error?error.message:'Recognition failed')+(captured?' — captured photo retained.':''));}}
    finally{running.current=false;setBusy(false);}
  }
  async function openCamera(){
    if(stream.current||running.current||disabled)return;
    const session=++generation.current;
    setLive(true);
    setNote('Allow camera access, then point at a sneaker or label.');
    try{
      const media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}});
      if(session!==generation.current){media.getTracks().forEach(track=>track.stop());return;}
      stream.current=media;
      // Wait for the preview element to mount.
      for(let i=0;i<20&&!video.current;i++)await new Promise(resolve=>setTimeout(resolve,50));
      if(session!==generation.current)return;
      const preview=video.current;
      if(!preview)throw new Error('Camera preview unavailable');
      preview.srcObject=media;
      await preview.play();
      setNote('Point at a barcode or tap Scan Sneaker Now.');
      while(session===generation.current){
        await new Promise(resolve=>setTimeout(resolve,900));
        if(session!==generation.current||running.current||!preview.videoWidth)continue;
        try{
          const {BrowserMultiFormatReader}=await import('@zxing/browser');
          const code=new BrowserMultiFormatReader().decodeFromCanvas(frameCanvas(preview)).getText();
          if(code&&!running.current)await scan(()=>captureFrame(preview),session);
        }catch{/* No barcode in this frame; keep the preview open. */}
      }
    }catch{
      if(session===generation.current){closeCamera();setNote('Camera unavailable. Allow camera access or upload a photo.');}
    }
  }
  async function scan(getFile:()=>File|Promise<File>,session?:number):Promise<boolean>{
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
      if(session!==undefined&&session!==generation.current)return false;
      const {result,message}=await send('smartscan',payload) as {result:SmartScanResult|null;message?:string};
      if(session!==undefined&&session!==generation.current)return false;
      if(result){
        if(session!==undefined)closeCamera();
        onMatch({...result,embedding},sneakerPhoto);
        setReleaseId(result.releaseId);
        setNote('Scan complete. Review and confirm the detected details below.');
        return true;
      }else{
        if(studio&&session===undefined) onManual(sneakerPhoto);
        setNote(message||'No match found. Try another photo or enter the details manually.');
      }
    }catch(error){
      if(session!==undefined&&session!==generation.current)return false;
      if(studio) onManual(sneakerPhoto);
      setNote(error instanceof Error?error.message:'Scan could not be completed.');
    }finally{running.current=false;setBusy(false);}
    return false;
  }

  return <section className="panel space-y-3">
    <h2>{studio?'SmartScan™ — Scan & Pin Sneaker':'SoldKicks SmartScan™'}</h2>
    <p className="muted">Point your camera at a sneaker, barcode, QR code or box label. SmartScan automatically looks for product details to help fill out your listing. Review all suggested details before publishing.</p>
    <div className="flex flex-wrap items-center gap-3">
      {!studio&&<button className="button primary" type="button" disabled={busy||disabled||live} onClick={()=>void openCamera()}>Open SmartScan Camera</button>}
      {studio&&snapshot&&<button className="button primary" type="button" disabled={busy||disabled} onClick={()=>void scan(snapshot)}>{busy?'Scanning…':'Scan Item'}</button>}
      <input id={fileId} type="file" accept={scanImageTypes.join(',')} className="hidden" disabled={busy||disabled} onChange={event=>{
        const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void scan(()=>file);
      }}/>
      <button type="button" disabled={busy||disabled||live} onClick={()=>document.getElementById(fileId)?.click()}>Upload a Photo</button>
      <button type="button" disabled={busy||disabled||live} onClick={()=>{setNote('');setReleaseId(undefined);onManual();}}>Manual Entry</button>
    </div>
    {live&&!disabled&&<div className="space-y-2">
      <div className="relative overflow-hidden rounded-xl border border-zinc-700 bg-black">
        <video ref={video} autoPlay muted playsInline className="w-full aspect-[3/4] max-h-[70vh] object-contain"/>
        <div aria-hidden="true" className="pointer-events-none absolute inset-3">
          {['top-0 left-0 border-t-2 border-l-2 rounded-tl-lg','top-0 right-0 border-t-2 border-r-2 rounded-tr-lg','bottom-0 left-0 border-b-2 border-l-2 rounded-bl-lg','bottom-0 right-0 border-b-2 border-r-2 rounded-br-lg'].map(c=><span key={c} className={'absolute h-8 w-8 border-orange-400 '+c}/>)}
        </div>
      </div>
      <p className="muted">Fit the entire shoe inside the preview. Barcodes scan automatically. Tip: Scan the shoe, box barcode, or inside size tag for exact model &amp; US retail price.</p>
      <button className="primary w-full" type="button" disabled={busy||disabled} onClick={()=>void scanNow()}>{busy?'Capturing & analyzing…':'Scan Sneaker Now'}</button>
      <button type="button" onClick={closeCamera}>Close Camera</button>
    </div>}
    <p role="status">{note}</p>
    {releaseId&&<Link className="text-sm underline" href={'/releases/'+releaseId} target="_blank" rel="noreferrer">View the DropWatch release</Link>}
  </section>;
}
