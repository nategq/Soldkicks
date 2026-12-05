'use client';

import Image from 'next/image';
import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {normalizeScanSizeTag,scanSizeTagPattern} from '@/lib/smartscan-size';
import {scanImageTypes} from '@/lib/smartscan';
import {clipEmbedding} from '@/lib/smartscan-local';
import {readLocalBarcode,readLocalLabelDetails,validLocalSneakerPhoto,whileScanning} from './local-camera';
import {startLiveScan} from './live-camera';
import {scanDeadline,type LiveScanCandidate} from './live-scan-gate';

type Match={
  id:string;brand:string|null;model:string|null;colorway:string|null;styleCode:string|null;retailPrice:number|null;
  description:string|null;referencePhotoUrl?:string;source:string;verificationToken?:string;
};
type Confidence='exact'|'possible'|null;
type Lookup={matches:Match[];confidence?:Confidence;verificationToken?:string;visualAvailable?:boolean};
type Selected={match:Match;confidence:Confidence;token?:string};

const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const displayName=(match:Match)=>[match.brand,match.model].filter(Boolean).join(' ')||'Unknown model';

function referenceUrl(raw?:string){
  if(!raw)return undefined;
  if(raw.startsWith('/')&&!raw.startsWith('//')&&!raw.includes('\\'))return raw;
  try{
    const url=new URL(raw);
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:undefined;
  }catch{return undefined;}
}

async function post<T>(path:string,body:object,signal?:AbortSignal):Promise<T>{
  const result=await fetch('/api/smartscan/public'+path,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal,
  });
  const data=await result.json().catch(()=>null);
  if(!result.ok||!data) throw new Error(result.status===429?'Too many lookups right now. Please try again in a few minutes.':
    typeof data?.error==='string'?data.error:'SmartScan could not finish that lookup. Try again.');
  return data as T;
}

function Snapshot({src,alt,fallback}:{src?:string;alt:string;fallback:string}){
  const [failed,setFailed]=useState<string>();
  return src&&failed!==src?<Image src={src} unoptimized width={384} height={384} alt={alt}
    onError={()=>setFailed(src)} className="aspect-square w-full rounded-lg bg-black object-contain"/>:
    <div className="flex aspect-square items-center justify-center rounded-lg border border-dashed border-[#006BB6]/55 bg-black/60 p-2 text-center text-xs text-[#dce8f4] sm:text-sm">{fallback}</div>;
}

function MatchList({matches,onSelect,label}:{matches:Match[];onSelect:(match:Match)=>void;label:string}){
  return <ul aria-label={label} className="space-y-1.5">
    {matches.map(match=><li key={match.id}>
      <button type="button" onClick={()=>onSelect(match)} className="button min-h-11 w-full justify-start gap-x-2 text-left">
        <span className="min-w-0 wrap-break-word">{displayName(match)}</span>
        {match.styleCode&&<span className="min-w-0 wrap-break-word text-xs font-normal text-[#dce8f4]">{match.styleCode}</span>}
      </button>
    </li>)}
  </ul>;
}

export default function PublicScanner(){
  const [camera,setCamera]=useState(false);
  const [cameraMessage,setCameraMessage]=useState('');
  const [photoUrl,setPhotoUrl]=useState<string>();
  const [busy,setBusy]=useState(false);
  const [scanComplete,setScanComplete]=useState(false);
  const [scanResult,setScanResult]=useState<Lookup>();
  const [selected,setSelected]=useState<Selected>();
  const [query,setQuery]=useState('');
  const [searchResult,setSearchResult]=useState<Lookup>();
  const [searchState,setSearchState]=useState<'idle'|'searching'|'done'|'error'>('idle');
  const [note,setNote]=useState('');
  const [searchError,setSearchError]=useState('');
  const [correction,setCorrection]=useState(false);
  const [feedbackPending,setFeedbackPending]=useState(false);
  const [feedbackNote,setFeedbackNote]=useState('');
  const [confirmState,setConfirmState]=useState<'confirmed'|'queued'>();
  const [editModel,setEditModel]=useState('');
  const [editStyleCode,setEditStyleCode]=useState('');
  const [editSize,setEditSize]=useState('');
  const [suggestedSize,setSuggestedSize]=useState<string>();
  const searchId=useId();
  const fileInput=useRef<HTMLInputElement>(null);
  const cameraView=useRef<HTMLDialogElement>(null);
  const comparison=useRef<HTMLElement>(null);
  const cameraRequest=useRef<AbortController|null>(null);
  const cameraMatch=useRef<LiveScanCandidate|undefined>(undefined);
  const lastCameraMiss=useRef<{photo:File;result:Lookup;candidate:LiveScanCandidate;size?:string}|null>(null);
  const preview=useRef<HTMLVideoElement>(null);
  const stream=useRef<MediaStream|null>(null);
  const cameraVersion=useRef(0);
  const scanVersion=useRef(0);
  const selectionVersion=useRef(0);
  const activeRequest=useRef<AbortController|null>(null);
  const [consumedProof,setConsumedProof]=useState<string|null>(null);
  const photoObjectUrl=useRef<string|null>(null);
  const processing=useRef(false);
  const mounted=useRef(true);

  useEffect(()=>{
    mounted.current=true;
    return ()=>{
      mounted.current=false;
      cameraVersion.current=-1;
      scanVersion.current=-1;
      activeRequest.current?.abort();
      cameraRequest.current?.abort();
      stream.current?.getTracks().forEach(track=>track.stop());
      if(photoObjectUrl.current)URL.revokeObjectURL(photoObjectUrl.current);
      photoObjectUrl.current=null;
    };
  },[]);

  useEffect(()=>{
    const value=query.trim();
    if(value.length<2)return;
    const control=new AbortController();
    const timeout=window.setTimeout(()=>{
      setSearchState('searching');
      void post<Lookup>('',{query:value},control.signal).then(result=>{
        if(!control.signal.aborted){setSearchResult(result);setSearchState('done');}
      }).catch(error=>{
        if(!control.signal.aborted){
          setSearchError(error instanceof Error?error.message:'Could not search the catalog.');
          setSearchState('error');
        }
      });
    },400);
    return ()=>{window.clearTimeout(timeout);control.abort();};
  },[query]);

  function closeCamera(){
    cameraVersion.current++;
    cameraRequest.current?.abort();
    cameraRequest.current=null;
    stream.current?.getTracks().forEach(track=>track.stop());
    stream.current=null;
    if(preview.current)preview.current.srcObject=null;
    if(cameraView.current?.open)cameraView.current.close();
    setCamera(false);
  }

  function select(match:Match,result:Lookup){
    selectionVersion.current++;
    setSelected({match,confidence:result.confidence??'possible',token:match.verificationToken??result.verificationToken});
    setConfirmState(undefined);
    setFeedbackNote('');
    setEditModel(match.model??'');
    setEditStyleCode(match.styleCode??'');
  }

  async function scanPhoto(photo:File){
    if(processing.current)return;
    if(!validLocalSneakerPhoto(photo)){
      setNote('Choose a JPG, PNG, or WebP photo smaller than 12 MB.');
      return;
    }
    cameraMatch.current=undefined;
    closeCamera();
    activeRequest.current?.abort();
    const request=new AbortController();
    activeRequest.current=request;
    const version=++scanVersion.current;
    const selectionAtStart=++selectionVersion.current;
    const current=()=>mounted.current&&version===scanVersion.current&&!request.signal.aborted;
    processing.current=true;
    setBusy(true);
    setScanComplete(false);
    setScanResult(undefined);
    setSelected(undefined);
    setConfirmState(undefined);
    setFeedbackNote('');
    setEditModel('');
    setEditStyleCode('');
    setEditSize('');
    setSuggestedSize(undefined);
    setNote('Looking for a barcode on this device…');
    if(photoObjectUrl.current)URL.revokeObjectURL(photoObjectUrl.current);
    photoObjectUrl.current=URL.createObjectURL(photo);
    setPhotoUrl(photoObjectUrl.current);

    try{
      let code=await readLocalBarcode(photo);
      if(!current())return;
      if(!code){
        setNote('Reading the box label on this device…');
        const label=await readLocalLabelDetails(photo,request.signal);
        if(!current())return;
        code=label?.styleCode;
        setSuggestedSize(label?.sizeTag);
      }
      if(!current())return;
      let result:Lookup={matches:[],confidence:null};
      if(code){
        setNote('Checking the catalog code…');
        result=await post<Lookup>('',{code},request.signal);
      }
      if(!result.matches.length){
        setNote('Comparing the photo on this device…');
        const embedding=await clipEmbedding(photo);
        if(!current())return;
        if(embedding)result=await post<Lookup>('',{...(code?{code}:{}),embedding},request.signal);
        else if(!code)result=await post<Lookup>('',{},request.signal);
      }
      if(!current())return;
      setScanResult(result);
      setScanComplete(true);
      if(result.matches[0]&&selectionAtStart===selectionVersion.current)select(result.matches[0],result);
      setNote(result.matches.length?result.confidence==='exact'?'Catalog match found. Review the details.':
        'Possible match found. Compare the details before confirming.':
        code?'No catalog match for that code. Try searching by model name or style code.':
        'No catalog match. Try a clear box label or search by model name or style code.');
    }catch(error){
      if(current()){
        setScanComplete(true);
        setNote(error instanceof Error?error.message:'SmartScan could not finish. Your photo is still available.');
      }
    }finally{
      if(current()){processing.current=false;setBusy(false);}
    }
  }

  function showCameraResult(photo:File,result:Lookup,candidate:LiveScanCandidate,size?:string){
    if(!cameraView.current?.open)return;
    cameraMatch.current=candidate;
    closeCamera();
    if(photoObjectUrl.current)URL.revokeObjectURL(photoObjectUrl.current);
    photoObjectUrl.current=URL.createObjectURL(photo);
    setPhotoUrl(photoObjectUrl.current);
    setScanResult(result);
    setScanComplete(true);
    setSuggestedSize(size);
    setSelected(undefined);
    setConfirmState(undefined);
    setFeedbackNote('');
    setEditModel('');
    setEditStyleCode('');
    setEditSize('');
    setCorrection(!result.matches.length);
    if(result.matches[0])select(result.matches[0],result);
    setNote(result.matches.length?'Match found. Compare the sneaker before confirming.':
      'No match yet. Search by model or SKU, or submit a correction.');
    requestAnimationFrame(()=>{
      if(!mounted.current)return;
      comparison.current?.focus({preventScroll:true});
      comparison.current?.scrollIntoView({block:'start',behavior:'instant'});
    });
  }

  function reviewCameraMiss(){
    const last=lastCameraMiss.current;
    if(last)showCameraResult(last.photo,last.result,last.candidate,last.size);
    else {closeCamera();setNote('Search by model or style code below.');}
  }

  async function openCamera(next?:LiveScanCandidate,saved?:string){
    const view=cameraView.current;
    if(camera||view?.open||processing.current||stream.current)return;
    const version=++cameraVersion.current;
    const control=new AbortController();
    cameraRequest.current=control;
    lastCameraMiss.current=null;
    const current=()=>mounted.current&&version===cameraVersion.current&&!control.signal.aborted;
    try{
      if(!view?.showModal||!navigator.mediaDevices?.getUserMedia)throw new Error('This browser cannot open the camera.');
      view.showModal();
      setCamera(true);
      setNote('');
      setCameraMessage('Allow camera access to start.');
      const media=await navigator.mediaDevices.getUserMedia({
        audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280}},
      });
      if(!current()){media.getTracks().forEach(track=>track.stop());return;}
      stream.current=media;
      const video=preview.current;
      if(!video)throw new Error('Camera preview unavailable.');
      video.srcObject=media;
      await video.play();
      if(!current())return;
      setCameraMessage(next?(saved??'Ready.')+' Point at the next sneaker or box label.':'Scanning automatically. Hold the sneaker or label steady.');
      // Only use the local visual model when there is approved reference data.
      const catalog=post<Lookup>('',{},scanDeadline(control.signal,8000)).catch(()=>undefined);
      let pauseUntil=0;
      startLiveScan(video,control.signal,async(photo,candidate)=>{
        if(!current()||Date.now()<pauseUntil)return;
        const signal=scanDeadline(control.signal,25_000);
        setCameraMessage(candidate.code?'Checking the barcode…':'Checking this view. Hold steady…');
        try{
          let code=candidate.code;
          let size:string|undefined;
          let result:Lookup|undefined;
          if(!code){
            const labelSignal=scanDeadline(signal,8000);
            const label=await whileScanning(readLocalLabelDetails(photo,labelSignal),labelSignal);
            code=label?.styleCode;
            size=label?.sizeTag;
          }
          if(signal.aborted||!current())return;
          if(code)result=await post<Lookup>('',{code},signal);
          if(!result?.matches.length&&(await catalog)?.visualAvailable===true&&current()&&!signal.aborted){
            const embedding=await whileScanning(clipEmbedding(photo,signal),signal);
            if(embedding&&current()&&!signal.aborted)result=await post<Lookup>('',{embedding},signal);
          }
          if(!current())return;
          if(signal.aborted){setCameraMessage('Move closer to the label or try a clearer angle. Still scanning…');return;}
          if(result?.matches.length){showCameraResult(photo,result,candidate,size);return;}
          const miss=result??await catalog;
          if(!current())return;
          if(miss?.verificationToken)lastCameraMiss.current={photo,result:miss,candidate,size};
          setCameraMessage('No match yet. Move closer to the inside style tag or box barcode.');
        }catch(error){
          if(!current())return;
          pauseUntil=Date.now()+15_000;
          setCameraMessage(error instanceof Error?error.message:'Scan paused. Try again shortly or search by model.');
        }
      },next);
    }catch{
      if(current()){
        closeCamera();
        setNote('Camera unavailable. Check camera permission or search by model or style code.');
      }
    }
  }

  function clear(){
    cameraMatch.current=undefined;
    lastCameraMiss.current=null;
    activeRequest.current?.abort();
    scanVersion.current++;
    selectionVersion.current++;
    processing.current=false;
    setBusy(false);
    setScanComplete(false);
    setScanResult(undefined);
    setSelected(undefined);
    setConfirmState(undefined);
    setCorrection(false);
    setQuery('');
    setSearchState('idle');
    setSearchResult(undefined);
    setSearchError('');
    setFeedbackNote('');
    setEditModel('');
    setEditStyleCode('');
    setEditSize('');
    setSuggestedSize(undefined);
    setNote('');
    if(photoObjectUrl.current)URL.revokeObjectURL(photoObjectUrl.current);
    photoObjectUrl.current=null;
    setPhotoUrl(undefined);
  }

  function skipLiveMatch(){
    const last=cameraMatch.current;
    if(!last||feedbackPending)return;
    clear();
    void openCamera(last);
  }

  function changeQuery(value:string){
    setQuery(value);
    setSearchResult(undefined);
    setSearchError('');
    setSearchState(value.trim().length>=2?'searching':'idle');
  }

  async function sendFeedback(action:'approve'|'edit'){
    const token=action==='edit'
      ?[scanResult?.verificationToken,searchResult?.verificationToken,selected?.token]
        .find(value=>value&&value!==consumedProof)
      :selected?.token;
    if(!token||feedbackPending)return;
    const model=editModel.trim(),styleCode=editStyleCode.trim();
    const sizeTag=action==='edit'?normalizeScanSizeTag(editSize):'';
    if(sizeTag&&!scanSizeTagPattern.test(sizeTag)){
      setFeedbackNote('Enter the size exactly as printed, like US 10.5, EU 42 2/3, or leave it blank.');
      return;
    }
    if(action==='edit'&&!model&&!styleCode){setFeedbackNote('Enter a model name or style code to suggest a correction.');return;}
    const useCatalog=selected&&model===(selected.match.model??'')&&styleCode===(selected.match.styleCode??'');
    setFeedbackPending(true);
    setFeedbackNote('');
    const version=selectionVersion.current;
    try{
      const result=await post<{status:'confirmed'|'queued'}>('/feedback',{
        token,action,...(selected&&(action==='approve'||useCatalog)?{catalogId:selected.match.id}:{}),
        ...(sizeTag?{sizeTag}:{}),
        ...(action==='edit'&&!useCatalog?{...(model?{model}:{}),...(styleCode?{styleCode}:{})}:{}),
      });
      if(mounted.current&&version===selectionVersion.current){
        setConsumedProof(token);
        setConfirmState(result.status);
        const message=result.status==='confirmed'?'Match confirmed.':action==='approve'?'Match confirmation sent for review.':'Correction submitted for catalog review.';
        const last=cameraMatch.current;
        if(last){clear();await openCamera(last,message);}
        else setFeedbackNote(message);
      }
    }catch(error){
      if(mounted.current&&version===selectionVersion.current)
        setFeedbackNote(error instanceof Error?error.message:'Could not save your feedback.');
    }finally{if(mounted.current)setFeedbackPending(false);}
  }

  const current=selected?.match;
  const canCorrect=Boolean(selected?.token??scanResult?.verificationToken??searchResult?.verificationToken);
  const correctionReady=[scanResult?.verificationToken,searchResult?.verificationToken,selected?.token]
    .some(value=>value&&value!==consumedProof);
  return <div className="min-w-0 space-y-4">
    <section className="space-y-3" aria-label="Scanner controls">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="primary min-h-11" aria-haspopup="dialog" disabled={busy||camera||feedbackPending} onClick={()=>void openCamera()}>Open Camera</button>
        <input ref={fileInput} type="file" accept={scanImageTypes.join(',')} className="hidden" aria-label="Sneaker photo" disabled={busy} onChange={event=>{
          const file=event.currentTarget.files?.[0];event.currentTarget.value='';
          if(file)void scanPhoto(file);
        }}/>
        <button type="button" className="min-h-11" disabled={busy} onClick={()=>fileInput.current?.click()}>Choose Photo</button>
        {(photoUrl||current)&&<button type="button" className="min-h-11" onClick={()=>clear()}>Clear Scan</button>}
      </div>
      <p className="text-xs text-[#e1edf8] sm:text-sm">Camera frames stay on this device. Confirming or correcting a match helps the catalog; it never creates a listing. SmartScan does not authenticate sneakers.</p>
      {note&&<p role="status" className="text-sm font-medium text-[#f7efe6]">{note}</p>}
    </section>

    <dialog ref={cameraView} aria-label="SmartScan camera" className="smartscan-camera-view" onCancel={event=>{
      event.preventDefault();
      closeCamera();
    }}>
      <video ref={preview} autoPlay muted playsInline aria-label="Live camera preview"/>
      <div className="smartscan-camera-controls">
        <p>Move closer for the tag, or step back to fit the whole shoe or boot.</p>
        {cameraMessage&&<p role="status">{cameraMessage}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="min-h-11" onClick={reviewCameraMiss}>Search or Edit Match</button>
          <button type="button" className="min-h-11" onClick={closeCamera}>Close Camera</button>
        </div>
      </div>
    </dialog>

    <section ref={comparison} tabIndex={-1} aria-label="Side-by-side sneaker comparison" className="grid min-w-0 grid-cols-2 items-start gap-2 sm:gap-4">
      <div className="min-w-0 space-y-2 rounded-xl border border-[#006BB6]/55 bg-zinc-950 p-2 sm:p-3">
        <h2 className="!text-sm sm:!text-xl">Your scan</h2>
        <Snapshot src={photoUrl} alt="Your selected sneaker or box photo" fallback="Open the camera to scan, or choose a photo"/>
      </div>
      <div className="min-w-0 space-y-2 rounded-xl border border-[#006BB6]/55 bg-zinc-950 p-2 sm:p-3">
        <h2 className="!text-sm sm:!text-xl">Catalog result</h2>
        <Snapshot src={referenceUrl(current?.referencePhotoUrl)} alt={current?displayName(current)+' reference':'Catalog reference'}
          fallback={current?'Reference photo not available':scanComplete?'No catalog match':'A match will appear here'}/>
        {current&&<>
          <p className="inline-block rounded-full border border-[#F58426]/50 px-2 py-1 text-xs font-bold text-[#F58426]">
            {confirmState==='confirmed'?'Match confirmed':selected?.confidence==='exact'?'Exact catalog match':'Possible match'}
          </p>
          <h3 className="wrap-break-word font-bold">{displayName(current)}</h3>
          {current.colorway&&<p className="wrap-break-word text-xs text-[#e1edf8] sm:text-sm">{current.colorway}</p>}
          {current.styleCode&&<p className="wrap-break-word text-xs text-[#e1edf8] sm:text-sm">SKU: {current.styleCode}</p>}
          <p className="wrap-break-word text-xs font-semibold sm:text-sm">
            {typeof current.retailPrice==='number'&&Number.isFinite(current.retailPrice)?'US MSRP: '+dollars.format(current.retailPrice):'US MSRP not available'}
          </p>
        </>}
      </div>
    </section>

    {(current||scanComplete)&&<h2 className="!text-lg">Is this the sneaker?</h2>}
    {scanComplete&&!current&&<p className="text-sm text-[#e1edf8]">No verified reference was found. Try a box label or enter the model or SKU under Edit Match.</p>}
    {current?.description&&<p className="wrap-break-word text-sm text-[#e1edf8]">{current.description}</p>}
    {scanResult&&scanResult.matches.length>1&&<section aria-label="Other scan matches" className="space-y-2">
      <h2 className="!text-base">Compare possible matches</h2>
      <MatchList matches={scanResult.matches} label="Scan matches" onSelect={match=>select(match,scanResult)}/>
    </section>}

    <section aria-label="Search or correct the match" className="space-y-3 rounded-xl border border-[#006BB6]/45 bg-zinc-950/85 p-3 sm:p-4">
      <label htmlFor={searchId}>Search the catalog by model or style code</label>
      <input id={searchId} value={query} type="search" autoComplete="off" maxLength={64} placeholder="e.g. Dunk Low or DD1391-100"
        onChange={event=>changeQuery(event.currentTarget.value)}/>
      {searchState==='searching'&&<p role="status" className="text-sm">Searching the catalog…</p>}
      {searchState==='error'&&<p role="status" className="text-sm">{searchError}</p>}
      {searchState==='done'&&searchResult&&(searchResult.matches.length?
        <MatchList matches={searchResult.matches} label="Catalog search results" onSelect={match=>select(match,searchResult)}/>:
        <p role="status" className="text-sm">No catalog matches yet. Try a shorter model name or the exact style code from the box.</p>)}
      <div className="flex flex-wrap gap-2">
        {selected?.token&&confirmState!=='confirmed'&&confirmState!=='queued'&&
          <button type="button" className="min-h-11" onClick={()=>void sendFeedback('approve')} disabled={feedbackPending}>✓ Approve Match</button>}
        {scanComplete&&cameraMatch.current&&<button type="button" className="min-h-11" disabled={feedbackPending} onClick={skipLiveMatch}>
          {current?'Not This Sneaker':'Keep Scanning'}
        </button>}
        {canCorrect&&confirmState!=='queued'&&<button type="button" className="min-h-11" aria-expanded={correction} onClick={()=>setCorrection(value=>!value)}>
          {correction?'Hide Correction':'Edit Match'}
        </button>}
      </div>
      {correction&&canCorrect&&confirmState!=='queued'&&<form aria-label="Edit Match" className="grid gap-2 rounded-lg border border-[#006BB6]/60 p-3 sm:grid-cols-2" onSubmit={(event:FormEvent)=>{event.preventDefault();void sendFeedback('edit');}}>
        <label>Correct model<input value={editModel} maxLength={100} onChange={event=>{setEditModel(event.currentTarget.value);changeQuery(event.currentTarget.value.slice(0,64));}}/></label>
        <label>Correct style code<input value={editStyleCode} maxLength={64} onChange={event=>{setEditStyleCode(event.currentTarget.value);changeQuery(event.currentTarget.value.slice(0,64));}}/></label>
        <label>Sneaker size (optional)<input value={editSize} maxLength={20} autoComplete="off" placeholder="e.g. US 10.5 or EU 42"
          onChange={event=>setEditSize(event.currentTarget.value)}/></label>
        {suggestedSize&&!editSize&&<button type="button" className="justify-self-start" onClick={()=>setEditSize(suggestedSize)}>Use detected size: {suggestedSize}</button>}
        <p className="text-xs text-[#e1edf8] sm:col-span-2">Only share the size printed on the shoe or box tag. It’s reviewed separately and never changes the model match.</p>
        <button type="submit" className="min-h-11 justify-self-start sm:col-span-2" disabled={feedbackPending||!correctionReady}>Send for Review</button>
      </form>}
      {feedbackNote&&<p role="status" className="text-sm">{feedbackNote}</p>}
    </section>

  </div>;
}
