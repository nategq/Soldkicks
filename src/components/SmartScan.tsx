'use client';

import Link from 'next/link';
import {useState,useId,useRef,useEffect} from 'react';
import {send} from '@/lib/market';
import {clipEmbedding} from '@/lib/smartscan-local';
import {maxScanImageBytes,scanImageTypes,type SmartScanResult} from '@/lib/smartscan';
import SmartScanCameraView from './SmartScanCameraView';
import {startLiveScan} from '@/app/scan/live-camera';
import {fetchScanCatalog,inspectLiveScan} from '@/app/scan/live-lookup';
import {scanDeadline} from '@/app/scan/live-scan-gate';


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
  const cameraView=useRef<HTMLDialogElement>(null);
  const cameraRequest=useRef<AbortController|null>(null);
  const [allowAi,setAllowAi]=useState(false);
  const stream=useRef<MediaStream|null>(null);
  const generation=useRef(0);
  const running=useRef(false);
  const [live,setLive]=useState(false);
  function closeCamera(){
    generation.current++;
    cameraRequest.current?.abort();
    cameraRequest.current=null;
    stream.current?.getTracks().forEach(track=>track.stop());
    stream.current=null;
    if(video.current)video.current.srcObject=null;
    if(cameraView.current?.open)cameraView.current.close();
    setLive(false);
  }
  useEffect(()=>()=>{
    generation.current++;
    cameraRequest.current?.abort();
    stream.current?.getTracks().forEach(track=>track.stop());
    stream.current=null;
  },[]);
  useEffect(()=>{
    if(!disabled)return;
    generation.current++;
    cameraRequest.current?.abort();
    stream.current?.getTracks().forEach(track=>track.stop());
    stream.current=null;
    if(video.current)video.current.srcObject=null;
    if(cameraView.current?.open)cameraView.current.close();
    const reset=window.setTimeout(()=>setLive(false),0);
    return ()=>window.clearTimeout(reset);
  },[disabled]);

  async function openCamera(){
    const view=cameraView.current;
    if(studio||view?.open||stream.current||running.current||disabled)return;
    const session=++generation.current;
    const control=new AbortController();
    cameraRequest.current=control;
    const current=()=>session===generation.current&&!control.signal.aborted;
    try{
      if(!view?.showModal||!navigator.mediaDevices?.getUserMedia)throw new Error('Camera unsupported');
      view.showModal();
      setLive(true);
      setNote('Allow camera access, then point at a sneaker or label.');
      const media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280}}});
      if(!current()){media.getTracks().forEach(track=>track.stop());return;}
      stream.current=media;
      const preview=video.current;
      if(!preview)throw new Error('Camera preview unavailable');
      preview.srcObject=media;
      await preview.play();
      if(!current())return;
      setNote('Scanning automatically. Hold the sneaker or label steady.');
      const catalog=fetchScanCatalog({},scanDeadline(control.signal,8000)).catch(()=>undefined);
      let triedAi=false;
      startLiveScan(preview,control.signal,async(photo,candidate)=>{
        if(!current())return;
        const signal=scanDeadline(control.signal,25_000);
        setNote('Checking this view. Hold steady…');
        try{
          const {result,code,embedding}=await inspectLiveScan(photo,candidate,catalog,signal);
          if(!current())return;
          if(signal.aborted){setNote('Move closer to the label or try a clearer angle. Still scanning…');return;}
          const match=result?.matches[0];
          if(match){
            closeCamera();
            onMatch({brand:match.brand,model:match.model,colorway:match.colorway,styleCode:match.styleCode,
              retailPrice:match.retailPrice,description:match.description,referencePhotoUrl:match.referencePhotoUrl,
              source:'catalog',embedding,releaseId:match.releaseId},code?undefined:photo);
            setReleaseId(match.releaseId);
            setNote('Scan complete. Review or edit the details before publishing.');
            return;
          }
          if(allowAi&&!triedAi){
            triedAi=true;
            await scan(()=>photo,session,candidate.code);
            return;
          }
          setNote('No match yet. Move closer to the inside style tag or box barcode.');
        }catch(error){
          if(current())setNote(error instanceof Error?error.message:'SmartScan could not finish. Try a clearer view.');
        }
      });
    }catch{
      if(current()){closeCamera();setNote('Camera unavailable. Allow camera access or upload a photo.');}
    }
  }
  async function scan(getFile:()=>File|Promise<File>,session?:number,knownCode?:string):Promise<boolean>{
    if(running.current||disabled) return false;
    running.current=true;
    setBusy(true);
    setReleaseId(undefined);
    setNote('Scanning…');
    let sneakerPhoto:File|undefined;
    try{
      const file=await getFile();
      if(!scanImageTypes.some(type=>type===file.type)||file.size>8*1024*1024) throw new Error('Choose a JPG, PNG, or WebP image up to 8 MB.');
      let code=knownCode;
      let label:string|undefined;
      const image=await visionImage(file);
      if(!code)try{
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
      {!studio&&<button className="button primary" type="button" disabled={busy||disabled} onClick={()=>void openCamera()}>Open SmartScan Camera</button>}
      {studio&&snapshot&&<button className="button primary" type="button" disabled={busy||disabled} onClick={()=>void scan(snapshot)}>{busy?'Scanning…':'Scan Item'}</button>}
      <input id={fileId} type="file" accept={scanImageTypes.join(',')} className="hidden" disabled={busy||disabled} onChange={event=>{
        const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void scan(()=>file);
      }}/>
      <button type="button" disabled={busy||disabled||live} onClick={()=>document.getElementById(fileId)?.click()}>Upload a Photo</button>
      <button type="button" disabled={busy||disabled||live} onClick={()=>{setNote('');setReleaseId(undefined);onManual();}}>Manual Entry</button>
    </div>
    {!studio&&<>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="!w-auto" checked={allowAi} disabled={busy||disabled||live} onChange={event=>setAllowAi(event.currentTarget.checked)}/>
        <span>Try AI if the catalog finds no match. One camera frame may be sent to Google Gemini for recognition.</span>
      </label>
      <SmartScanCameraView dialogRef={cameraView} videoRef={video} message={note} onClose={closeCamera}/>
    </>}
    {!live&&<p role="status">{note}</p>}
    {releaseId&&<Link className="text-sm underline" href={'/releases/'+releaseId} target="_blank" rel="noreferrer">View the DropWatch release</Link>}
  </section>;
}
