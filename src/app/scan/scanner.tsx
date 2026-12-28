'use client';

import Image from 'next/image';
import Link from 'next/link';
import {useCallback,useEffect,useEffectEvent,useId,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {normalizeScanSizeTag,scanSizeTagPattern} from '@/lib/smartscan-size';
import {scanImageTypes,type SmartScanResult} from '@/lib/smartscan';
import {wideFrameBudget} from '@/lib/smartscan-full-frame';
import {primeClip} from '@/lib/smartscan-local';
import {openSmartScanStream,preferSmartScanContinuousFocus,waitForSmartScanPlayback,waitForSmartScanSource} from './camera-access';
import {localLabelReader,prepareVisionPhoto,readLocalBarcode,validLocalSneakerPhoto,whileScanning} from './local-camera';
import {startLiveScan,type CameraSubjectCheck} from './live-camera';
import {inspectShoePresence,primeShoePresence} from './on-device-shoe';
import {scanDeadline,type LiveScanCandidate} from './live-scan-gate';
import {fetchScanCatalog,loadLiveScanCatalog,inspectAutomaticScan,type ScanLookup as Lookup,type ScanMatch as Match} from './live-lookup';
import {approvedScanReference} from './reference-photo';
import {recentScanMatches} from './recent-match';
import {SmartScanVisionConsent,useSmartScanVision} from './vision-consent';
import SmartScanCameraView from '@/components/SmartScanCameraView';
import {readScanJson} from './scan-http';
import ReferencePhotoCredit from '@/components/ReferencePhotoCredit';
import {referencePhotoCredit} from '@/lib/reference-photo-credit';
import {CrowdCatalogForm,crowdReviewLabel,submitCrowdFrame} from './crowd-catalog-form';
import {categoryLabel,releaseDateLabel,confidenceReason,nextScanAngle} from '@/lib/smartscan-camera-first.mjs';
import {marketValueDisplay} from '@/lib/smartscan-market-value.mjs';

type Confidence='exact'|'possible'|null;
type Selected={match:Match;confidence:Confidence;token?:string;matchReason?:Lookup['matchReason']};
type Captured={photo:File;initial?:Match;code?:string;size?:string;embedding?:number[]};

const cameraShoeCheck:CameraSubjectCheck={
  presence:inspectShoePresence,
  verifyCode:(code,signal)=>fetchScanCatalog({code},signal),
};

const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const displayName=(match:Match)=>[match.brand,match.model].filter(Boolean).join(' ')||'Unknown model';

const referenceUrl=(match?:Match)=>approvedScanReference(match,process.env.NEXT_PUBLIC_SUPABASE_URL);

async function post<T>(path:string,body:object,signal?:AbortSignal,keepalive=false):Promise<T>{
  const result=await fetch('/api/smartscan/public'+path,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal,keepalive,
  });
  return readScanJson<T>(result,path==='/feedback'?'Saving scan feedback failed':'Catalog request failed');
}

function Snapshot({src,alt,fallback}:{src?:string;alt:string;fallback:string}){
  const [failed,setFailed]=useState<string>();
  return src&&failed!==src?<Image src={src} unoptimized width={384} height={384} alt={alt}
    onError={()=>setFailed(src)} className="aspect-[4/3] w-full max-h-48 rounded-lg bg-black object-contain"/>:
    <div className="flex aspect-[4/3] max-h-48 items-center justify-center rounded-lg border border-dashed border-[#006BB6]/55 bg-black/60 p-2 text-center text-xs text-[#dce8f4] sm:text-sm">{fallback}</div>;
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

export default function SharedScanner({disabled=false,onDraftMatch,getVideoSource,submitContextActions,onCameraClose,mode='automatic',autoStart=false,reviewUnmatched=false,canSaveCatalog=false,libraryLinks=false}:{
  mode?:'automatic'|'photo';autoStart?:boolean;reviewUnmatched?:boolean;canSaveCatalog?:boolean;libraryLinks?:boolean;onCameraClose?:()=>void;
  disabled?:boolean;onDraftMatch?:(result:SmartScanResult,photo?:File)=>void;
  getVideoSource?:()=>HTMLVideoElement|undefined|null;
  submitContextActions?:(result:SmartScanResult,photo:File|undefined,close:()=>void)=>ReactNode;
}){
  const recent=useRef(recentScanMatches());
  const capture=useRef<Captured|undefined>(undefined);
  const [sheetCapture,setSheetCapture]=useState<Captured>();

  const vision=useSmartScanVision();
  const access=useRef(false);
  const [camera,setCamera]=useState(false);
  const [contextCloseRequested,requestContextClose]=useState(false);
  const [cameraMessage,setCameraMessage]=useState('');
  const [cameraSignal,setCameraSignal]=useState<'searching'|'steady'|'locked'>('searching');
  const [cameraWorking,setCameraWorking]=useState(false);
  const [photoUrl,setPhotoUrl]=useState<string>();
  const [busy,setBusy]=useState(false);
  const [scanComplete,setScanComplete]=useState(false);
  const [scanIssue,setScanIssue]=useState('');
  const [fromCamera,setFromCamera]=useState(false);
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
  const cameraPhotoInput=useRef<HTMLInputElement>(null);
  const autoAttempted=useRef(false);
  const cameraView=useRef<HTMLDialogElement>(null);
  const searchOrEditButton=useRef<HTMLButtonElement>(null);
  const comparison=useRef<HTMLElement>(null);
  const searchInput=useRef<HTMLInputElement>(null);
  const cameraRequest=useRef<AbortController|null>(null);
  const recognition=useRef<AbortController|null>(null);
  const scanAnyway=useRef<(()=>void)|null>(null);
  const restartRecognition=useRef<((previous?:LiveScanCandidate)=>void)|null>(null);
  const ownedStream=useRef<MediaStream|null>(null);
  const cameraMatch=useRef<LiveScanCandidate|undefined>(undefined);
  const preview=useRef<HTMLVideoElement>(null);
  const stream=useRef<MediaStream|null>(null);
  const cameraVersion=useRef(0);
  const scanVersion=useRef(0);
  const selectionVersion=useRef(0);
  const activeRequest=useRef<AbortController|null>(null);
  const [consumedProof,setConsumedProof]=useState<string|null>(null);
  const photoObjectUrl=useRef<string|null>(null);
  const pickerVote=useRef<AbortController|null>(null);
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
      pickerVote.current?.abort();
      ownedStream.current?.getTracks().forEach(track=>track.stop());
      if(photoObjectUrl.current)URL.revokeObjectURL(photoObjectUrl.current);
      photoObjectUrl.current=null;
    };
  },[]);

  useEffect(()=>{
    access.current=disabled;
    if(!disabled)return;
    const timeout=window.setTimeout(()=>{
      cameraVersion.current++;
      cameraRequest.current?.abort();
      cameraRequest.current=null;
      restartRecognition.current=null;
      scanAnyway.current=null;
      setCameraWorking(false);
      ownedStream.current?.getTracks().forEach(track=>track.stop());
      ownedStream.current=null;
      stream.current=null;
      if(preview.current)preview.current.srcObject=null;
      if(cameraView.current?.open)cameraView.current.close();
      setCamera(false);
      setFromCamera(false);
      setSheetCapture(undefined);
    },0);
    return ()=>window.clearTimeout(timeout);
  },[disabled]);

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
    },reviewUnmatched?220:400);
    return ()=>{window.clearTimeout(timeout);control.abort();};
  },[query,reviewUnmatched]);

  const closeCamera=useCallback(()=>{
    cameraVersion.current++;
    cameraRequest.current?.abort();
    cameraRequest.current=null;
    restartRecognition.current=null;
    scanAnyway.current=null;
    setCameraWorking(false);
    ownedStream.current?.getTracks().forEach(track=>track.stop());
    ownedStream.current=null;
    stream.current=null;
    if(preview.current)preview.current.srcObject=null;
    if(cameraView.current?.open)cameraView.current.close();
    setCamera(false);
  },[]);

  function select(match:Match,result:Lookup){
    selectionVersion.current++;
    setSelected({match,confidence:result.confidence??'possible',token:match.verificationToken??result.verificationToken,matchReason:result.matchReason});
    setConfirmState(undefined);
    setFeedbackNote('');
    setEditModel(match.model??'');
    setEditStyleCode(match.styleCode??'');
  }

  async function scanPhoto(photo:File){
    if(disabled||processing.current)return;
    if(!validLocalSneakerPhoto(photo)){
      setNote('Choose a JPG, PNG, or WebP photo smaller than 12 MB.');
      return;
    }
    cameraMatch.current=undefined;
    capture.current=undefined;
    setSheetCapture(undefined);
    setFromCamera(false);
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
    setScanIssue('');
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
      const probe=loadLiveScanCatalog(request.signal);
      const barcode=await whileScanning(readLocalBarcode(photo),scanDeadline(request.signal,5000));
      if(!current())return;
      setNote(barcode?'Checking the catalog code…':'Checking the label and comparing the photo on this device…');
      const {result:lookup,code,size,embedding}=await inspectAutomaticScan(photo,{code:barcode,signature:[]},
        probe,scanDeadline(request.signal,30_000),request.signal,
        async(file,catalog,signal)=>{
          if(!catalog?.visionAvailable||!catalog.verificationToken)return;
          const sanitized=await prepareVisionPhoto(file,scanDeadline(signal,4000));
          if(signal.aborted)return;
          if(!sanitized)throw new Error('Could not prepare the photo for Gemini. Try a new photo or search by style code.');
          return vision.tryVision(sanitized,catalog,signal);
        },wideFrameBudget(),stage=>{if(current())setNote(stage+'…');});
      if(!current())return;
      const result=lookup??{matches:[],confidence:null};
      setSuggestedSize(size);
      const captured={photo,initial:result.matches[0],code,size,embedding};
      capture.current=captured;
      setSheetCapture(captured);
      setScanResult(result);
      setScanComplete(true);
      if(result.matches[0]&&selectionAtStart===selectionVersion.current)select(result.matches[0],result);
      setNote(result.matches[0]?.source==='gemini'?'Uncataloged AI suggestion. Compare the details before confirming.':result.matches.length?result.confidence==='exact'?'Catalog match found. Review the details.':
        'Possible match found. Compare the details before confirming.':
        code?'No catalog match for that code. Try searching by model name or style code.':
        'No catalog match. Try a clear box label or search by model name or style code.');
    }catch(error){
      if(current()){
        const message=error instanceof Error?error.message:'SmartScan could not finish. Your photo is still available.';
        setScanComplete(true);
        setScanIssue(message);
        setNote(message);
      }
    }finally{
      if(current()){processing.current=false;setBusy(false);}
    }
  }

  function showCameraResult(photo:File|undefined,result:Lookup,candidate:LiveScanCandidate,size?:string,code?:string,embedding?:number[],issue='',manual=false){
    if(!cameraView.current?.open)return;
    cameraMatch.current={code:candidate.code,signature:candidate.signature};
    const captured=photo?{photo,initial:result.matches[0],code,size,embedding}:undefined;
    capture.current=captured;
    setSheetCapture(captured);
    recognition.current?.abort();
    setFromCamera(true);
    if(photoObjectUrl.current)URL.revokeObjectURL(photoObjectUrl.current);
    photoObjectUrl.current=photo?URL.createObjectURL(photo):null;
    setPhotoUrl(photoObjectUrl.current??undefined);
    setScanResult(result);
    setScanComplete(!manual);
    setScanIssue(issue);
    setSuggestedSize(size);
    setSelected(undefined);
    setConfirmState(undefined);
    setFeedbackNote('');
    setEditModel('');
    setEditStyleCode(!result.matches.length&&code&&!/^\d{8,14}$/.test(code)?code:'');
    setEditSize('');
    setCorrection(!result.matches.length);
    if(result.matches[0])select(result.matches[0],result);
    setNote(issue||(result.matches[0]?.source==='gemini'?'Uncataloged AI suggestion. Compare the details before confirming.':
      result.matches.length?'Match found. Compare the sneaker before confirming.':
      result.pending?'This is a pending catalog suggestion. Check the identity before approving.':
      result.alternatives?.length?'Compare up to three possible matches. Only confirm the right pair.':
      code?'Read '+code+'. No verified match yet. Search or submit a correction.':
        'No catalog match. Search by model or SKU, or submit a correction.'));
    requestAnimationFrame(()=>{
      if(!mounted.current)return;
      (manual?searchInput.current:comparison.current)?.focus({preventScroll:true});
    });
  }

  function reviewCameraMiss(){
    const video=preview.current;
    if(!video?.videoWidth||!video.videoHeight){
      setCameraMessage('Wait for the camera before searching.');
      return;
    }
    const session=cameraRequest.current;
    showCameraResult(undefined,{matches:[]},{signature:[]},undefined,undefined,undefined,'',true);
    if(session)void post<Lookup>('',{},scanDeadline(session.signal,6000)).then(result=>{
      if(cameraRequest.current===session&&cameraMatch.current?.signature.length===0)setScanResult(result);
    }).catch(()=>{});
  }

  async function openCamera(){
    const view=cameraView.current;
    if(disabled||access.current||camera||view?.open||processing.current||stream.current)return;
    const version=++cameraVersion.current;
    const session=new AbortController();
    cameraRequest.current=session;
    const current=()=>mounted.current&&version===cameraVersion.current&&!session.signal.aborted;
    try{
      if(!view?.showModal||(!getVideoSource&&!navigator.mediaDevices?.getUserMedia))throw new Error('This browser cannot open the camera.');
      view.showModal();
      setCamera(true);
      setFromCamera(false);
      setNote('');
      setCameraMessage(getVideoSource?'Opening broadcast camera…':'Allow camera access to start.');
      let media:MediaStream;
      if(getVideoSource){
        const tracks=await waitForSmartScanSource(()=>{
          const source=getVideoSource();
          const shared=source?.srcObject;
          if(!(shared instanceof MediaStream))return;
          const live=shared.getVideoTracks().filter(track=>track.readyState==='live');
          return live.length?live:undefined;
        },session.signal);
        // Borrow video only. Never stop tracks owned by the live broadcast.
        media=new MediaStream(tracks);
      }else{
        media=await openSmartScanStream(session.signal);
        void preferSmartScanContinuousFocus(media,session.signal);
        if(!current()){media.getTracks().forEach(track=>track.stop());return;}
        ownedStream.current=media;
      }
      if(!current())return;
      stream.current=media;
      const video=preview.current;
      if(!video)throw new Error('Camera preview unavailable.');
      video.srcObject=media;
      await waitForSmartScanPlayback(video,session.signal);
      if(!current())return;
      setCameraSignal('searching');
      if(reviewUnmatched)primeShoePresence();
      setCameraMessage(reviewUnmatched?'Looking for one clear shoe or box barcode…':'Scanning shoe or barcode…');
      const catalog=loadLiveScanCatalog(session.signal,!reviewUnmatched);
      const takeFullFramePass=wideFrameBudget();
      const readLabel=localLabelReader(session.signal);
      let pauseUntil=0;
      restartRecognition.current=(previous?:LiveScanCandidate)=>{
        if(!current())return;
        recognition.current?.abort();
        const control=new AbortController();
        recognition.current=control;
        const stop=()=>control.abort();
        session.signal.addEventListener('abort',stop,{once:true});
        control.signal.addEventListener('abort',()=>session.signal.removeEventListener('abort',stop),{once:true});
        scanAnyway.current=startLiveScan(video,control.signal,async(photo,candidate)=>{
          if(!current()||access.current||control.signal.aborted)return;
          if(Date.now()<pauseUntil){setCameraWorking(false);return;}
          const signal=scanDeadline(control.signal,25_000);
          setCameraMessage(candidate.code?'Barcode detected. Matching catalog…':'Scanning shoe… Matching on this device.');
          try{
            const {result,size,code,embedding}=await inspectAutomaticScan(photo,candidate,catalog,signal,control.signal,vision.tryVision,takeFullFramePass,stage=>{
              if(current()&&!control.signal.aborted&&stage!=='Matching catalog')setCameraMessage(stage+'…');
            });
            if(!current()||control.signal.aborted)return;
            if(signal.aborted&&!result?.matches.length){
              pauseUntil=Date.now()+5000;
              showCameraResult(photo,result??{matches:[]},candidate,size,code,embedding,
                'Matching timed out. Try a well-lit side view or search by style code.');
              return;
            }
            if(result&&(result.matches.length||(reviewUnmatched&&result.pending)||(!reviewUnmatched&&result.alternatives?.length))){
              if(result.matches[0]&&recent.current.has(result.matches[0])){
                setCameraMessage('Already reviewed. Point at the next sneaker, or choose Scan Again.');
                return;
              }
              showCameraResult(photo,result,candidate,size,code,embedding);
              return;
            }
            setCameraMessage('No catalog match yet. Try a different angle, or choose Search or Edit Sneaker.');
          }catch(error){
            if(!current()||control.signal.aborted)return;
            pauseUntil=Date.now()+15_000;
            showCameraResult(photo,{matches:[]},candidate,undefined,candidate.code,undefined,
              error instanceof Error?error.message:'Scan paused. Try again shortly or search by model.');
          }finally{
            if(current())setCameraWorking(false);
          }
        },previous,readLabel,status=>{
          if(!current()||access.current||control.signal.aborted||Date.now()<pauseUntil)return;
          if(status==='capturing'||status==='capturing_barcode'){
            setCameraSignal('locked');
            setCameraWorking(true);
            setCameraMessage(status==='capturing_barcode'?'Barcode detected. Capturing…':'Scanning shoe… Hold steady.');
          }else if(status==='subject_steady'){
            setCameraSignal('steady');
            setCameraMessage('Shoe in view. Hold still for a moment.');
            void catalog.then(value=>{if(current()&&!control.signal.aborted&&value?.visualAvailable)primeClip();});
          }else if(status==='subject_searching'||status==='subject_loading'||status==='subject_unavailable'){
            setCameraSignal('searching');
            setCameraMessage(status==='subject_loading'?'Preparing shoe detection. You can still scan a box barcode.':
              status==='subject_unavailable'?'Shoe detection is unavailable. Try a box barcode or search by model.':
                'Looking for one shoe. Move closer and show a clear side view.');
          }else if(status==='capture_failed'){
            setCameraSignal('searching');
            pauseUntil=Date.now()+4000;
            setCameraWorking(false);
            setCameraMessage('Could not capture the frame. Move back into the light or tap Scan Anyway to retry.');
          }else if(status==='preview_unavailable'){
            setCameraWorking(false);
            setCameraMessage('No live camera frame yet. Check camera access or return to the camera.');
          }else if(status==='wait'){
            setCameraMessage('Scanner is busy or recently checked this view. Wait a moment or change the angle.');
          }else if(status==='low_light'){
            setCameraSignal('searching');
            setCameraMessage('Scanning… Add light for a clearer view.');
          }else if(status==='glare'){
            setCameraSignal('searching');
            setCameraMessage('Scanning… Try tilting away from the glare.');
          }else{
            setCameraMessage(message=>message.startsWith('No catalog match yet.')||message.startsWith('Already reviewed.')
              ?message:'Scanning shoe or barcode…');
          }
        },()=>current()&&!access.current&&Date.now()>=pauseUntil,reviewUnmatched?(photo,candidate)=>{
          if(!current()||control.signal.aborted)return;
          setCameraWorking(false);
          showCameraResult(photo,{matches:[]},candidate,undefined,candidate.code);
          // Reuse the bounded public feedback token, never send this photo for a suggestion.
          void catalog.then(ready=>{
            if(current()&&capture.current?.photo===photo&&ready?.verificationToken)
              setScanResult(result=>result?{...result,verificationToken:result.verificationToken??ready.verificationToken}:result);
          });
        }:undefined,reviewUnmatched?cameraShoeCheck:undefined);
        const runOnce=scanAnyway.current;
        scanAnyway.current=()=>{
          if(Date.now()<pauseUntil)setCameraMessage(message=>message.endsWith(' Please wait.')?message:message+' Please wait.');
          else runOnce?.();
        };
      };
      restartRecognition.current();
    }catch(error){
      if(current()){
        closeCamera();
        const denied=error instanceof DOMException&&(error.name==='NotAllowedError'||error.name==='SecurityError');
        setNote(denied?'Camera access is blocked. Allow camera access for SoldKicks in Safari or your browser, then tap Open Camera.':
          error instanceof Error&&getVideoSource?error.message:'Camera unavailable. Tap Open Camera to try again, check camera permission, or search by model or style code.');
      }
    }
  }

  const startFromEntry=useEffectEvent(()=>{
    if(autoAttempted.current)return;
    autoAttempted.current=true;
    vision.reset();
    void openCamera();
  });
  useEffect(()=>{
    if(!autoStart||disabled||mode!=='automatic')return;
    const timer=window.setTimeout(()=>startFromEntry(),0);
    return ()=>window.clearTimeout(timer);
  },[autoStart,disabled,mode]);

  const clear=useCallback(()=>{
    cameraMatch.current=undefined;
    capture.current=undefined;
    pickerVote.current?.abort();
    setSheetCapture(undefined);
    setFromCamera(false);
    activeRequest.current?.abort();
    scanVersion.current++;
    selectionVersion.current++;
    processing.current=false;
    setBusy(false);
    setScanComplete(false);
    setScanIssue('');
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
  },[]);
  useEffect(()=>{
    if(!contextCloseRequested)return;
    const timer=window.setTimeout(()=>{
      closeCamera();
      clear();
      requestContextClose(false);
    },0);
    return ()=>window.clearTimeout(timer);
  },[contextCloseRequested,closeCamera,clear]);

  function resumeLiveMatch(message?:string){
    const last=cameraMatch.current;
    recent.current.remember(capture.current?.initial);
    recent.current.remember(selected?.match);
    recent.current.hold(capture.current?.initial,selected?.match);
    clear();
    setCameraSignal('searching');
    setCameraMessage(message?(message+' Point at the next pair.'):'Ready. Point at the next pair.');
    restartRecognition.current?.(last);
  }

  function collapseCameraResult(){
    if(!cameraView.current?.open||!fromCamera)return;
    const focused=document.activeElement;
    if(focused instanceof HTMLElement&&cameraView.current.contains(focused))focused.blur();
    resumeLiveMatch();
    // Restore focus outside the hidden sheet after React removes inert.
    requestAnimationFrame(()=>{
      if(cameraView.current?.open&&!cameraMatch.current)searchOrEditButton.current?.focus({preventScroll:true});
    });
  }

  function skipLiveMatch(){
    if(!cameraMatch.current||feedbackPending||disabled)return;
    const rejected=selected?.match??capture.current?.initial;
    const token=selected?.token??rejected?.verificationToken??scanResult?.verificationToken;
    resumeLiveMatch();
    if(rejected?.source==='catalog'&&token){
      // Rejection never traps a visitor in the result panel when feedback is unavailable.
      const session=cameraRequest.current;
      void post('/feedback',{token,action:'reject',catalogId:rejected.id},
        scanDeadline(new AbortController().signal,6000),true).catch(()=>{
          // Do not replace newer recognition guidance with an obsolete error.
          if(session&&cameraRequest.current===session&&!cameraMatch.current)
            setCameraMessage(message=>message.startsWith('Ready.')?'Ready. That rejection was not saved. Point at the next pair.':message);
        });
    }
  }

  function rejectPhotoMatch(){
    const rejected=selected?.match;
    const token=selected?.token;
    clear();
    if(rejected?.source==='catalog'&&token)
      void post('/feedback',{token,action:'reject',catalogId:rejected.id},
        scanDeadline(new AbortController().signal,6000),true).catch(()=>{});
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
    if(!token||feedbackPending||disabled)return;
    const model=action==='approve'?selected?.match.model??'':editModel.trim();
    const styleCode=action==='approve'?'':editStyleCode.trim();
    const sizeTag=action==='edit'?normalizeScanSizeTag(editSize):'';
    if(sizeTag&&!scanSizeTagPattern.test(sizeTag)){
      setFeedbackNote('Enter the size exactly as printed, like US 10.5, EU 42 2/3, or leave it blank.');
      return;
    }
    if(action==='edit'&&!model&&!styleCode){setFeedbackNote('Enter a model name or style code to suggest a correction.');return;}
    const aiSuggestion=selected?.match.source==='gemini';
    const useCatalog=!aiSuggestion&&selected&&model===(selected.match.model??'')&&styleCode===(selected.match.styleCode??'');
    setFeedbackPending(true);
    setFeedbackNote('');
    const version=selectionVersion.current;
    try{
      const result=await post<{status:'confirmed'|'queued'}>('/feedback',{
        token,action:aiSuggestion?'edit':action,...(selected&&!aiSuggestion&&(action==='approve'||useCatalog)?{catalogId:selected.match.id}:{}),
        ...(sizeTag?{sizeTag}:{}),
        ...((action==='edit'||aiSuggestion)&&!useCatalog?{...(model?{model}:{}),...(styleCode?{styleCode}:{})}:{}),
      },cameraRequest.current?scanDeadline(cameraRequest.current.signal,8000):undefined);
      if(mounted.current&&version===selectionVersion.current){
        setConsumedProof(token);
        setConfirmState(result.status);
        const message=result.status==='confirmed'?'Match confirmed.':action==='approve'?'Match confirmation sent for review.':'Correction submitted for catalog review.';
        const last=cameraMatch.current;
        if(last||(mode==='photo'&&capture.current)){
          const frame=capture.current;
          const match=selected?.match;
          if(onDraftMatch&&!submitContextActions&&!access.current){
            const catalog=action==='approve'||useCatalog?match:undefined;
            onDraftMatch({
              brand:catalog?.brand??null,model:catalog?.model??(model||null),colorway:catalog?.colorway??null,
              styleCode:catalog?.styleCode??(styleCode||null),retailPrice:catalog?.retailPrice??null,
              description:catalog?.description??null,referencePhotoUrl:referenceUrl(catalog),
              source:catalog?.source==='catalog'?'catalog':catalog?.source==='gemini'?'gemini':'label',
              embedding:catalog?.source==='catalog'&&catalog.id===frame?.initial?.id?frame?.embedding:undefined,
              releaseId:catalog?.releaseId,
            },frame&&!frame.code&&!frame.size?frame.photo:undefined);
          }
          if(last&&(onDraftMatch||submitContextActions))resumeLiveMatch(message);
          else setFeedbackNote(message);
        }
        else setFeedbackNote(message);
      }
    }catch(error){
      if(mounted.current&&version===selectionVersion.current)
        setFeedbackNote(error instanceof Error?error.message:'Could not save your feedback.');
    }finally{if(mounted.current)setFeedbackPending(false);}
  }

  async function pickReference(match:Match,result:Lookup){
    if(disabled||feedbackPending||pickerVote.current)return;
    const frame=capture.current;
    select(match,result);
    setCorrection(false);
    changeQuery('');
    if(!reviewUnmatched||!frame?.photo)return;
    requestAnimationFrame(()=>comparison.current?.scrollIntoView({block:'nearest'}));
    if(!match.brand||!match.model||!match.colorway){
      setFeedbackNote('Reference linked. Add the exact colorway in Edit Sneaker before submitting your approval.');
      return;
    }
    const control=new AbortController();
    pickerVote.current=control;
    const version=selectionVersion.current;
    setFeedbackPending(true);
    setFeedbackNote('Reference linked. Checking your photo for approval…');
    const form=new FormData();
    form.set('brand',match.brand);form.set('model',match.model);form.set('colorway',match.colorway);
    if(match.styleCode)form.set('sku',match.styleCode);
    try{
      const saved=await submitCrowdFrame(frame.photo,form,'vote',control.signal,
        ()=>{if(mounted.current&&version===selectionVersion.current)setFeedbackNote('Reference linked. Saving your approval…');},frame.embedding);
      if(mounted.current&&version===selectionVersion.current&&!control.signal.aborted){
        setFeedbackNote(crowdReviewLabel(saved.state)+(saved.guest?' Sign in and verify your email to count toward approval.':''));
      }
    }catch(error){
      if(mounted.current&&version===selectionVersion.current&&!control.signal.aborted)
        setFeedbackNote(error instanceof Error?'Reference linked, but the approval didn’t count. '+error.message:'Reference linked, but the approval didn’t count.');
    }finally{
      control.abort();
      if(pickerVote.current===control)pickerVote.current=null;
      if(mounted.current)setFeedbackPending(false);
    }
  }
  function openReferencePicker(){
    setCorrection(true);
    requestAnimationFrame(()=>searchInput.current?.focus({preventScroll:true}));
  }

  const chosen=selected?.match;
  const editingUnmatched=correction&&Boolean(chosen)
    &&(editModel!==(chosen?.model??'')||editStyleCode!==(chosen?.styleCode??''));
  const current=editingUnmatched?undefined:chosen;
  const canCorrect=Boolean(selected?.token??scanResult?.verificationToken??searchResult?.verificationToken);
  const correctionReady=[scanResult?.verificationToken,searchResult?.verificationToken,selected?.token]
    .some(value=>value&&value!==consumedProof);
  const reviewedReference=referenceUrl(current);
  const closest=(scanResult?.alternatives??[]).filter(match=>match.id!==scanResult?.matches[0]?.id&&Boolean(match.verificationToken)).slice(0,3);
  const picker=reviewUnmatched&&(!fromCamera||!current||correction);
  const referencePicker=picker&&<section aria-label="Sneaker reference picker" className="grid min-w-0 gap-2 rounded-xl border border-[#006BB6]/55 bg-zinc-950 p-3">
    <h2 className="!text-base">Find a matching reference</h2>
    <label htmlFor={searchId}>Search brand, model, colorway or SKU</label>
    <input ref={searchInput} id={searchId} value={query} type="search" autoComplete="off" maxLength={64}
      placeholder="e.g. Dunk Low or DD1391-101" onChange={event=>changeQuery(event.currentTarget.value)}/>
    {Boolean(sheetCapture)&&<p className="text-xs">Tap a matching card to link your scan and submit an approval. Your photo is checked, not retained.</p>}
    {searchState==='searching'&&<p role="status">Searching references…</p>}
    {searchState==='error'&&<p role="status">{searchError}</p>}
    {searchState==='done'&&searchResult&&(searchResult.matches.length?<ul aria-label="Matching catalog references" className="grid gap-2 sm:grid-cols-2">
      {searchResult.matches.map(match=><li key={match.id} className="min-w-0">
        <button type="button" className="grid w-full min-w-0 gap-1 rounded-lg border border-[#006BB6]/60 bg-zinc-900 p-2 text-left"
          disabled={disabled||feedbackPending} onClick={()=>void pickReference(match,searchResult)}>
          <Snapshot src={referenceUrl(match)} alt={displayName(match)+' reference'} fallback="Reference photo unavailable"/>
          <strong className="wrap-break-word">{displayName(match)}</strong>
          <span className="wrap-break-word text-xs">{match.colorway??'Colorway unverified'} · SKU: {match.styleCode??'Unverified'}</span>
          <span className="text-xs font-bold text-[#F58426]">{typeof match.retailPrice==='number'&&match.retailPrice>0
            ?'Original U.S. retail: '+dollars.format(match.retailPrice):'Retail price unverified'}</span>
        </button>
      </li>)}
    </ul>:<p role="status">No matching reference. Try another name or SKU, or identify a new sneaker below.</p>)}
  </section>;
  const review=(<>
    {(fromCamera||scanComplete)&&<h2 className="!text-base">Is this the sneaker or boot?</h2>}
    <section ref={comparison} tabIndex={-1} aria-label="Side-by-side sneaker comparison" className="grid min-w-0 grid-cols-2 items-stretch gap-2 sm:gap-4">
      <div className="min-w-0 space-y-2 rounded-xl border border-[#006BB6]/55 bg-zinc-950 p-2 sm:p-3">
        <h2 className="!text-sm sm:!text-xl">Your scan</h2>
        <Snapshot src={photoUrl} alt={fromCamera?'Current live scan of the sneaker or tag':'Your selected sneaker or box photo'} fallback={fromCamera?'Live camera is visible behind this panel.':mode==='photo'?'Take or choose a photo':'Open the camera to scan'}/>
      </div>
      <div className="min-w-0 space-y-2 rounded-xl border border-[#006BB6]/55 bg-zinc-950 p-2 sm:p-3">
        <h2 className="!text-sm sm:!text-xl">Catalog reference</h2>
        <Snapshot src={reviewedReference} alt={current?displayName(current)+' reference':'Catalog reference'}
          fallback={editingUnmatched?'Select an approved catalog result to preview its reference photo.':current?'No approved reference photo available':scanComplete?scanIssue?'Catalog check unavailable':'No catalog match':'A match will appear here'}/>
        {referencePhotoCredit(reviewedReference)&&<p className="text-xs"><ReferencePhotoCredit path={reviewedReference}/></p>}
      </div>
      {current&&<div className="col-span-2 min-w-0 space-y-3 rounded-xl border border-[#006BB6]/55 bg-zinc-950 p-3 sm:p-4">
        <p className="inline-block rounded-full border border-[#F58426]/50 px-2 py-1 text-xs font-bold text-[#F58426]">
          {confirmState==='confirmed'?'Match confirmed':selected?.confidence==='exact'?'Exact catalog match':current.source==='gemini'?'Uncataloged AI suggestion · not verified':'Possible match'}
        </p>
        <h3 className="wrap-break-word font-bold">{displayName(current)}</h3>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div className="min-w-0"><dt className="text-xs text-[#e1edf8]">Style code (SKU)</dt>
            <dd className="wrap-break-word font-semibold">{current.styleCode??'Not available'}</dd></div>
          <div className="min-w-0"><dt className="text-xs text-[#e1edf8]">Colorway</dt>
            <dd className="wrap-break-word font-semibold">{current.colorway??'Not available'}</dd></div>
          <div className="min-w-0"><dt className="text-xs text-[#e1edf8]">Category</dt>
            <dd className="wrap-break-word font-semibold">{categoryLabel(current.category)}</dd></div>
          <div className="min-w-0"><dt className="text-xs text-[#e1edf8]">Release date</dt>
            <dd className="wrap-break-word font-semibold">{releaseDateLabel(current.releaseDate,current.releaseId?'DropWatch':undefined)}</dd></div>
          <div className="col-span-2 rounded-md bg-zinc-900 p-2">
            <dt className="text-xs text-[#e1edf8]">Original U.S. retail (MSRP)</dt>
            <dd className="font-bold tabular-nums text-[#F58426]">{current.source==='catalog'&&typeof current.retailPrice==='number'&&Number.isFinite(current.retailPrice)&&current.retailPrice>0
              ?dollars.format(current.retailPrice):'Retail price unverified'}</dd>
          </div>
        </dl>
        <p className="text-xs text-[#e1edf8]">{confidenceReason({method:selected?.matchReason??(current.source==='catalog'?'visual':undefined),confidence:selected?.confidence,alternatives:closest.length})}</p>
        <p className="text-xs text-[#e1edf8]">{marketValueDisplay([]).label}. Market value appears only from SoldKicks completed sales, labelled with source and date — never from retail price.</p>
        {selected?.confidence!=='exact'&&nextScanAngle({confidence:selected?.confidence})&&
          <p className="text-xs text-[#e1edf8]">{nextScanAngle({confidence:selected?.confidence})?.prompt}</p>}
        {reviewUnmatched&&<p className="text-xs text-[#e1edf8]">Identifies the model. Does not verify authenticity.</p>}
        {libraryLinks&&current.source==='catalog'&&/^[a-f0-9-]{36}$/i.test(current.id)&&
          <nav aria-label="Matched sneaker actions" className="flex flex-wrap gap-2">
            <Link prefetch={false} href={'/footwear-library/'+encodeURIComponent(current.id)+'#library-sellers'} className="button min-h-11">Find on SoldKicks</Link>
            <Link prefetch={false} href={'/footwear-library/'+encodeURIComponent(current.id)} className="button min-h-11">Footwear Library</Link>
            <Link prefetch={false} href="/sell/post" className="button min-h-11">List a Pair</Link>
          </nav>}
      </div>}
    </section>

    {referencePicker}
    {reviewUnmatched&&fromCamera&&sheetCapture&&!scanIssue&&
      <CrowdCatalogForm key={current?.id??scanResult?.pending?.id??'new'} photo={sheetCapture.photo}
        match={current?.source==='catalog'?current:undefined} pending={scanResult?.pending}
        canLock={canSaveCatalog} onEdit={openReferencePicker} onIndexed={()=>{cameraMatch.current=undefined;}}/>}
    {current&&!(reviewUnmatched&&fromCamera&&sheetCapture)&&<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {selected?.token&&confirmState!=='confirmed'&&confirmState!=='queued'&&
        <button type="button" className="primary min-h-11" onClick={()=>void sendFeedback('approve')}
          disabled={disabled||feedbackPending}>{current.source==='gemini'?'Yes, suggest this sneaker':'Yes, this is my sneaker'}</button>}
      <button type="button" className="min-h-11" aria-expanded={correction} disabled={disabled||feedbackPending}
        onClick={()=>{setCorrection(value=>!value);setFeedbackNote('');}}>
        {correction?'Hide other matches':'Not right / Choose another match'}
      </button>
    </div>}
    {scanComplete&&!chosen&&<section aria-label="Scan outcome" className="space-y-2 rounded-xl border border-[#006BB6]/60 bg-zinc-950 p-3">
      <h2 className="!text-base">{scanIssue?'Could not finish this scan':scanResult?.pending?'Pending catalog suggestion':'No catalog match found'}</h2>
      <p role="status" className="text-sm text-[#e1edf8]">{scanIssue||'Try a box label, search by model or SKU, or suggest a missing pair.'}</p>
      <button type="button" className="min-h-11" onClick={openReferencePicker}>
        Search manually
      </button>
    </section>}
    {current?.description&&<p className="wrap-break-word text-sm text-[#e1edf8]">{current.description}</p>}
    {scanResult&&scanResult.matches.length>1&&<section aria-label="Other scan matches" className="space-y-2">
      <h2 className="!text-base">Compare possible matches</h2>
      <MatchList matches={scanResult.matches} label="Scan matches" onSelect={match=>select(match,scanResult)}/>
    </section>}

    {closest.length>0&&(correction||!chosen)&&<details open className="rounded-xl border border-[#006BB6]/45 p-3">
      <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">Not this shoe? Pick closest match</summary>
      <MatchList matches={closest} label="Closest catalog matches" onSelect={match=>select(match,{matches:[match],confidence:'possible',matchReason:'similar'})}/>
    </details>}

    <section aria-label="Search or correct the match" className="space-y-3 rounded-xl border border-[#006BB6]/45 bg-zinc-950/85 p-3 sm:p-4">
      {!picker&&(!fromCamera||correction)&&<>
      <label htmlFor={searchId}>Search the catalog by model or style code</label>
      <input ref={searchInput} id={searchId} value={query} type="search" autoComplete="off" maxLength={64} placeholder="e.g. Dunk Low or DD1391-100"
        onChange={event=>changeQuery(event.currentTarget.value)}/>
      {searchState==='searching'&&<p role="status" className="text-sm">Searching the catalog…</p>}
      {searchState==='error'&&<p role="status" className="text-sm">{searchError}</p>}
      {searchState==='done'&&searchResult&&(searchResult.matches.length?
        <MatchList matches={searchResult.matches} label="Catalog search results" onSelect={match=>select(match,searchResult)}/>:
        <p role="status" className="text-sm">No catalog matches yet. Try a shorter model name or the exact style code from the box.</p>)}
      </>}
      <div className="flex flex-wrap gap-2">
        {fromCamera&&<button type="button" className="min-h-11" disabled={disabled||feedbackPending} onClick={confirmState?collapseCameraResult:skipLiveMatch}>
          Keep Scanning
        </button>}
        {mode==='photo'&&scanComplete&&chosen&&<button type="button" className="min-h-11" disabled={disabled||feedbackPending} onClick={rejectPhotoMatch}>Not This Sneaker</button>}
        {!current&&(canCorrect||fromCamera)&&!(reviewUnmatched&&fromCamera&&sheetCapture&&!scanIssue)&&confirmState!=='queued'&&<button type="button" className="min-h-11" aria-expanded={correction} onClick={()=>setCorrection(value=>!value)}>
          {correction?'Close Edit':reviewUnmatched&&!scanResult?.matches.length?'Suggest a catalog entry':'Edit Sneaker'}
        </button>}
      </div>
      {correction&&(canCorrect||fromCamera)&&!(reviewUnmatched&&fromCamera&&sheetCapture&&!scanIssue)&&confirmState!=='queued'&&<form aria-label="Edit Sneaker" className="grid gap-2 rounded-lg border border-[#006BB6]/60 p-3 sm:grid-cols-2" onSubmit={(event:FormEvent)=>{event.preventDefault();void sendFeedback('edit');}}>
        <label>Correct model<input value={editModel} maxLength={100} onChange={event=>{setEditModel(event.currentTarget.value);changeQuery(event.currentTarget.value.slice(0,64));}}/></label>
        <label>Correct style code<input value={editStyleCode} maxLength={64} onChange={event=>{setEditStyleCode(event.currentTarget.value);changeQuery(event.currentTarget.value.slice(0,64));}}/></label>
        <label>Sneaker size (optional)<input value={editSize} maxLength={20} autoComplete="off" placeholder="e.g. US 10.5 or EU 42"
          onChange={event=>setEditSize(event.currentTarget.value)}/></label>
        {suggestedSize&&!editSize&&<button type="button" className="justify-self-start" onClick={()=>setEditSize(suggestedSize)}>Use detected size: {suggestedSize}</button>}
        <p className="text-xs text-[#e1edf8] sm:col-span-2">Only share the size printed on the shoe or box tag. It’s reviewed separately and never changes the model match.</p>
        <button type="submit" className="min-h-11 justify-self-start sm:col-span-2" disabled={disabled||feedbackPending||!correctionReady}>Send for Review</button>
      </form>}
      {current&&submitContextActions&&sheetCapture&&!feedbackPending&&submitContextActions({
        brand:current.brand,model:current.model,colorway:current.colorway,styleCode:current.styleCode,
        retailPrice:current.retailPrice,description:current.description,referencePhotoUrl:referenceUrl(current),
        source:current.source==='catalog'?'catalog':current.source==='gemini'?'gemini':'label',
        embedding:current.source==='catalog'&&current.id===sheetCapture.initial?.id?sheetCapture.embedding:undefined,
        releaseId:current.releaseId,
      },!sheetCapture.code&&!sheetCapture.size?sheetCapture.photo:undefined,()=>requestContextClose(true))}
      {feedbackNote&&<p role="status" className="text-sm">{feedbackNote}</p>}
    </section>

  </>);
  return <div className="min-w-0 space-y-4">
    <section className="space-y-3" aria-label="Scanner controls">
      {libraryLinks&&<Link prefetch={false} href="/library" className="inline-flex min-h-11 items-center font-semibold underline">Browse the Reference Library</Link>}
      <div className="flex flex-wrap gap-2">
        {mode==='automatic'&&<button type="button" className="primary min-h-11" aria-haspopup="dialog" disabled={disabled||busy||camera||feedbackPending} onClick={()=>{vision.reset();void openCamera();}}>Open Camera</button>}
        {mode==='photo'&&!getVideoSource&&<>
        {[{ref:cameraPhotoInput,label:'Take a sneaker photo',capture:'environment' as const},{ref:fileInput,label:'Upload a sneaker photo'}].map(input=><input
          key={input.label} ref={input.ref} type="file" accept={input.capture?'image/*':scanImageTypes.join(',')} capture={input.capture} className="hidden"
          aria-label={input.label} disabled={disabled||busy} onChange={event=>{
            const file=event.currentTarget.files?.[0];event.currentTarget.value='';
            if(file)void scanPhoto(file);
          }}/>)}
        <button type="button" className="primary min-h-11" disabled={disabled||busy} onClick={()=>cameraPhotoInput.current?.click()}>Take a Photo</button>
        <button type="button" className="min-h-11" disabled={disabled||busy} onClick={()=>fileInput.current?.click()}>Upload a Photo</button>
        </>}
        {(photoUrl||current)&&<button type="button" className="min-h-11" onClick={()=>clear()}>Clear Scan</button>}
      </div>
      <p className="text-xs text-[#e1edf8] sm:text-sm">Camera frames stay on this device during detection. {reviewUnmatched?'An explicit catalog approval sends one frame to SoldKicks for a shoe check; it is not retained.':'Sharing a frame with Google Gemini is optional.'} {onDraftMatch&&!submitContextActions?'Confirming or correcting can fill your draft. Review it before publishing.':'Confirming or correcting helps the catalog; it never creates a listing.'} SmartScan does not authenticate sneakers.</p>
      {(note||vision.checking)&&<p role="status" className="text-sm font-medium text-[#f7efe6]">{vision.checking?'Checking with Gemini…':note}</p>}
    </section>

    <SmartScanCameraView dialogRef={cameraView} videoRef={preview} message={vision.checking?'Checking with Gemini…':cameraMessage}
      onClose={()=>{closeCamera();if(fromCamera)clear();onCameraClose?.();}}
      onCollapseResult={collapseCameraResult}
      result={fromCamera?review:undefined}
      frozenFrame={reviewUnmatched&&fromCamera&&!scanResult?.matches.length&&!scanIssue?photoUrl:undefined}
      tracking={reviewUnmatched?cameraSignal:undefined}>
      <button type="button" className="min-h-11" disabled={disabled||cameraWorking} onClick={()=>{
        if(access.current||!cameraRequest.current||cameraRequest.current.signal.aborted)return;
        if(scanAnyway.current)scanAnyway.current();
        else setCameraMessage('Camera is not ready. Wait for the preview.');
      }}>{reviewUnmatched?'Check Shoe Now':'Scan Anyway'}</button>
      <button ref={searchOrEditButton} type="button" className="min-h-11" onClick={reviewCameraMiss}>Search or Edit Sneaker</button>
      <button type="button" className="min-h-11" onClick={()=>{
        recent.current=recentScanMatches();
        clear();
        setCameraSignal('searching');
        setCameraMessage('Ready. Hold the sneaker or boot steady.');
        restartRecognition.current?.();
      }}>Scan Again</button>
      {mode==='automatic'&&<SmartScanVisionConsent offer={vision.offer}/>}
    </SmartScanCameraView>
    {mode==='photo'&&<SmartScanVisionConsent offer={vision.offer}/>}
    {!camera&&review}
  </div>;
}
