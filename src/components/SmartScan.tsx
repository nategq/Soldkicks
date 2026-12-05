'use client';

import Link from 'next/link';
import Image from 'next/image';
import {useState,useId,useRef,useEffect} from 'react';
import {send} from '@/lib/market';
import {clipEmbedding} from '@/lib/smartscan-local';
import {maxScanImageBytes,scanImageTypes,styleCodePattern,type SmartScanResult} from '@/lib/smartscan';
import SmartScanCameraView from './SmartScanCameraView';
import {startLiveScan} from '@/app/scan/live-camera';
import {fetchScanCatalog,inspectAutomaticScan,type ScanMatch} from '@/app/scan/live-lookup';
import {SmartScanVisionConsent,useSmartScanVision} from '@/app/scan/vision-consent';
import {scanDeadline,type LiveScanCandidate} from '@/app/scan/live-scan-gate';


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
  const vision=useSmartScanVision();
  const [review,setReview]=useState<{match:ScanMatch;photo:File;candidate:LiveScanCandidate;embedding?:number[];code?:string;url:string;token?:string}>();
  const [editing,setEditing]=useState(false);
  const [editModel,setEditModel]=useState('');
  const [editCode,setEditCode]=useState('');
  const [saving,setSaving]=useState(false);
  const reviewUrl=useRef<string|null>(null);
  function dismissReview(){
    if(reviewUrl.current)URL.revokeObjectURL(reviewUrl.current);
    reviewUrl.current=null;
    setReview(undefined);
    setEditing(false);
  }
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
    if(reviewUrl.current)URL.revokeObjectURL(reviewUrl.current);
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

  async function openCamera(previous?:LiveScanCandidate){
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
      startLiveScan(preview,control.signal,async(photo,candidate)=>{
        if(!current())return;
        const signal=scanDeadline(control.signal,25_000);
        setNote('Checking this view. Hold steady…');
        try{
          const {result,code,embedding}=await inspectAutomaticScan(photo,candidate,catalog,signal,control.signal,vision.tryVision);
          if(!current())return;
          if(signal.aborted&&!result?.matches.length){setNote('Move closer to the label or try a clearer angle. Still scanning…');return;}
          const match=result?.matches[0];
          if(match){
            closeCamera();
            const url=URL.createObjectURL(photo);
            if(reviewUrl.current)URL.revokeObjectURL(reviewUrl.current);
            reviewUrl.current=url;
            setReview({match,photo,candidate,code,embedding,url,token:result?.verificationToken});
            setEditModel(match.model??'');
            setEditCode(match.styleCode??'');
            setNote('Compare the scan before using it in your draft.');
            return;
          }
          setNote('No match yet. Move closer to the inside style tag or box barcode.');
        }catch(error){
          if(current())setNote(error instanceof Error?error.message:'SmartScan could not finish. Try a clearer view.');
        }
      },previous);
    }catch{
      if(current()){closeCamera();setNote('Camera unavailable. Allow camera access or upload a photo.');}
    }
  }
  async function completeReview(action:'approve'|'edit'|'reject'){
    if(!review||saving||disabled)return;
    const {match,photo,code,embedding,candidate,token}=review;
    if(action==='reject'){dismissReview();void openCamera(candidate);return;}
    const model=editModel.trim(),styleCode=editCode.trim();
    if(action==='edit'&&(!model||styleCode&&!styleCodePattern.test(styleCode))){
      setNote('Enter a model and a valid style code, or leave the style code blank.');return;
    }
    setSaving(true);
    try{
      if(token&&(action==='edit'||match.source==='catalog'||match.model)){
        const feedback=action==='edit'?{action:'edit',model,...(styleCode?{styleCode}:{})}
          :match.source==='catalog'?{action:'approve',catalogId:match.id}:{action:'edit',model:match.model};
        const response=await fetch('/api/smartscan/public/feedback',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({token,...feedback}),signal:scanDeadline(new AbortController().signal,8000)});
        if(!response.ok&&action==='edit'){setNote('Could not submit this correction. Try again or keep scanning.');return;}
      }
      const corrected=action==='edit';
      onMatch({brand:match.brand,model:corrected?model:match.model,colorway:corrected?null:match.colorway,
        styleCode:corrected?styleCode||null:match.styleCode,retailPrice:corrected?null:match.retailPrice,
        description:corrected?null:match.description,referencePhotoUrl:corrected?undefined:match.referencePhotoUrl,
        source:corrected?'label':match.source==='gemini'?'gemini':'catalog',
        embedding:!corrected&&match.source==='catalog'?embedding:undefined,releaseId:corrected?undefined:match.releaseId},code?undefined:photo);
      setReleaseId(corrected?undefined:match.releaseId);
      dismissReview();
      void openCamera(candidate);
    }catch{
      setNote('Could not complete the scan. Try again or keep scanning.');
    }finally{setSaving(false);}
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
    {!studio&&<p className="font-semibold">Scan. Identify. Discover.</p>}
    <p className="muted">Point your camera at a sneaker, barcode, QR code or box label. SmartScan automatically looks for product details to help fill out your listing. Review all suggested details before publishing.</p>
    <div className="flex flex-wrap items-center gap-3">
      {!studio&&<button className="button primary" type="button" disabled={busy||disabled||saving||live} onClick={()=>{dismissReview();vision.reset();void openCamera();}}>Open SmartScan Camera</button>}
      {studio&&snapshot&&<button className="button primary" type="button" disabled={busy||disabled} onClick={()=>void scan(snapshot)}>{busy?'Scanning…':'Scan Item'}</button>}
      <input id={fileId} type="file" accept={scanImageTypes.join(',')} className="hidden" disabled={busy||disabled} onChange={event=>{
        const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void scan(()=>file);
      }}/>
      <button type="button" disabled={busy||disabled||live} onClick={()=>document.getElementById(fileId)?.click()}>Upload a Photo</button>
      <button type="button" disabled={busy||disabled||live} onClick={()=>{setNote('');setReleaseId(undefined);onManual();}}>Manual Entry</button>
    </div>
    {!studio&&<>
      <SmartScanCameraView dialogRef={cameraView} videoRef={video} message={note} onClose={closeCamera}>
        <SmartScanVisionConsent offer={vision.offer}/>
      </SmartScanCameraView>
      {review&&<section className="space-y-2" aria-label="Review sneaker identification">
        <h3>Is this the sneaker?</h3>
        <div className="grid grid-cols-2 gap-2">
          <Image unoptimized src={review.url} width={240} height={180} alt="Your scanned sneaker or label" className="aspect-[4/3] w-full object-contain"/>
          {review.match.referencePhotoUrl?
            <Image unoptimized src={review.match.referencePhotoUrl} width={240} height={180} alt="Approved catalog reference" className="aspect-[4/3] w-full object-contain"/>
            :<p className="muted">No approved reference photo yet</p>}
        </div>
        <p><strong>{review.match.brand} {review.match.model}</strong>{review.match.colorway?' · '+review.match.colorway:''}</p>
        {review.match.styleCode&&<p>SKU: {review.match.styleCode}</p>}
        {review.match.retailPrice!=null&&<p>Original US retail: {new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(review.match.retailPrice)}</p>}
        {review.match.description&&<p>{review.match.description}</p>}
        {review.match.source==='gemini'&&<p>AI suggestion, not verified.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={()=>void completeReview('approve')} disabled={saving||disabled}>✓ Approve &amp; Fill Draft</button>
          <button type="button" onClick={()=>void completeReview('reject')} disabled={saving||disabled}>Not This Sneaker</button>
          <button type="button" aria-expanded={editing} onClick={()=>setEditing(!editing)} disabled={saving||disabled}>Edit Match</button>
          <button type="button" onClick={dismissReview} disabled={saving}>Done Scanning</button>
        </div>
        {editing&&<form className="space-y-2" onSubmit={event=>{event.preventDefault();void completeReview('edit');}}>
          <label>Correct model<input value={editModel} onChange={event=>setEditModel(event.currentTarget.value)} maxLength={100} required/></label>
          <label>Correct style code<input value={editCode} onChange={event=>setEditCode(event.currentTarget.value)} maxLength={64}/></label>
          <button type="submit" disabled={saving||disabled}>Send Correction &amp; Fill Draft</button>
        </form>}
      </section>}
    </>}
    {!live&&<p role="status">{note}</p>}
    {releaseId&&<Link className="text-sm underline" href={'/releases/'+releaseId} target="_blank" rel="noreferrer">View the DropWatch release</Link>}
  </section>;
}
