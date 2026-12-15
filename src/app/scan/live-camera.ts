import {catalogBarcode,focusCrop,localLabelReader,snapshotCanvas,takeSneakerPhoto,whileScanning} from './local-camera';
import {liveScanGate,measureScanFrame,scanCadenceMs,scanDeadline,type LiveScanCandidate} from './live-scan-gate';

import {liveReviewMs,liveReviewScore} from './live-review';
import {createSubjectLock,subjectCheckCadenceMs} from './subject-lock';
import type {ScanLookup} from './live-lookup';

type ShoePresence='shoe'|'other'|'loading'|'unavailable';
export type CameraSubjectCheck={
  presence:(frame:HTMLCanvasElement,signal:AbortSignal)=>Promise<ShoePresence>;
  verifyCode:(code:string,signal:AbortSignal)=>Promise<ScanLookup|undefined>;
};

export type LiveScanStatus='scanning'|'low_light'|'glare'|'capturing'|'capturing_barcode'|'capture_failed'|'preview_unavailable'|'wait'|'subject_loading'|'subject_searching'|'subject_steady'|'subject_unavailable';

export function startLiveScan(video:HTMLVideoElement,signal:AbortSignal,
  onFrame:(photo:File,candidate:LiveScanCandidate)=>Promise<void>,previous?:LiveScanCandidate,
  readLabel=localLabelReader(signal),onStatus:(status:LiveScanStatus)=>void=()=>{},canSample=()=>true,
  onUnresolved?:(photo:File,candidate:LiveScanCandidate)=>void,subject?:CameraSubjectCheck){
  const gate=liveScanGate(previous);
  let readCode:((frame:HTMLCanvasElement)=>string|undefined)|undefined;
  let checking=false;
  let detecting=false;
  let checkingBarcode=false;
  let lastSubjectCheck=-Infinity;
  let lastBarcodeCheck=-Infinity;
  const subjectLock=createSubjectLock();
  const codeChecks=new Map<string,number>();
  let lastVideoTime=-1;
  let reviewTimer:ReturnType<typeof setTimeout>|undefined;
  let best:{frame:HTMLCanvasElement;candidate:LiveScanCandidate;score:number}|undefined;
  let reviewing=false;
  const resetReview=()=>{
    clearTimeout(reviewTimer);
    reviewTimer=undefined;
    best=undefined;
  };
  const hasLiveFrame=()=>!document.hidden&&!video.paused&&video.readyState>=2&&video.videoWidth>0&&video.videoHeight>0&&
    video.srcObject instanceof MediaStream&&video.srcObject.getVideoTracks().some(track=>track.readyState==='live'&&track.enabled&&!track.muted);
  const startReview=()=>{
    if(!onUnresolved||reviewTimer)return;
    const finish=()=>{
      if(subject&&checking&&!signal.aborted&&!document.hidden){
        // On a cold phone, don't label a good capture a miss while lookup is still running.
        reviewTimer=setTimeout(finish,400);
        return;
      }
      const saved=best;
      resetReview();
      if(!saved||signal.aborted||!hasLiveFrame()||!canSample())return;
      reviewing=true;
      void whileScanning(takeSneakerPhoto(saved.frame),scanDeadline(signal,2000)).then(photo=>{
        if(signal.aborted)return;
        if(photo)onUnresolved(photo,saved.candidate);
        else onStatus('capture_failed');
      }).catch(()=>{if(!signal.aborted)onStatus('capture_failed');}).finally(()=>{reviewing=false;});
    };
    reviewTimer=setTimeout(finish,liveReviewMs);
  };
  const grid=document.createElement('canvas');
  const side=96;
  const cell=side/8;
  grid.width=grid.height=side;
  const context=grid.getContext('2d',{willReadFrequently:true});
  const luma=new Uint8Array(side*side);
  // Printed labels and visual checks still run when the barcode decoder cannot load.
  void import('@zxing/browser').then(({BrowserMultiFormatReader})=>{
    if(signal.aborted)return;
    const reader=new BrowserMultiFormatReader();
    readCode=frame=>{
      try{return catalogBarcode(reader.decodeFromCanvas(frame).getText());}
      catch{return undefined;}
    };
  }).catch(()=>{});
  const capture=(frame:HTMLCanvasElement,candidate:LiveScanCandidate,score:number,manual:boolean)=>{
    if(signal.aborted||checking||reviewing||!hasLiveFrame()||!canSample())return;
    if(!gate(candidate,performance.now(),manual)){
      if(manual)onStatus('wait');
      else if((candidate.quality?.brightness??128)<15)onStatus('low_light');
      else if((candidate.quality?.brightness??128)>245)onStatus('glare');
      else if(!subject)onStatus('scanning');
      return;
    }
    checking=true;
    if(onUnresolved&&score>=0&&!candidate.exactLookup){
      if(!best)best={frame,candidate:{...candidate},score};
      startReview();
    }
    onStatus(candidate.code?'capturing_barcode':'capturing');
    candidate.label=candidate.exactLookup?undefined:readLabel(frame);
    if(!candidate.exactLookup)candidate.crop=focusCrop(frame).catch(()=>undefined);
    const photo=takeSneakerPhoto(frame);
    void whileScanning(photo,scanDeadline(signal,4000)).then(file=>{
      if(signal.aborted)return;
      if(!file){onStatus('capture_failed');return;}
      return onFrame(file,candidate);
    }).catch(()=>{if(!signal.aborted)onStatus('capture_failed');}).finally(()=>{checking=false;});
  };
  const sample=(manual=false)=>{
    if(signal.aborted||!canSample()||reviewing)return;
    if(checking&&manual){onStatus('wait');return;}
    if(checking&&(subject||!onUnresolved))return;
    if(!context||document.hidden||video.paused||video.readyState<2||!video.videoWidth||!video.videoHeight){
      if(document.hidden){resetReview();subjectLock.clear();}
      if(manual)onStatus('preview_unavailable');
      return;
    }
    const activeStream=video.srcObject;
    if(!(activeStream instanceof MediaStream)||!activeStream.getVideoTracks().some(track=>track.readyState==='live'&&track.enabled&&!track.muted)){
      onStatus('preview_unavailable');
      return;
    }
    if(!manual&&video.currentTime===lastVideoTime)return;
    lastVideoTime=video.currentTime;
    let frame:HTMLCanvasElement;
    let candidate:LiveScanCandidate;
    let score:number;
    try{
      // The signature covers the same entire frame the customer can see.
      context.drawImage(video,0,0,side,side);
      const pixels=context.getImageData(0,0,side,side).data;
      const signature=Array<number>(64).fill(0);
      for(let y=0;y<side;y++)for(let x=0;x<side;x++){
        const i=y*side+x;
        const grey=Math.round(.30*pixels[i*4]+.59*pixels[i*4+1]+.11*pixels[i*4+2]);
        luma[i]=grey;
        signature[Math.floor(y/cell)*8+Math.floor(x/cell)]+=grey/(cell*cell);
      }
      const quality=measureScanFrame(luma,side,side);
      score=liveReviewScore(quality);
      if(checking&&(!reviewTimer||score<0||score<=(best?.score??-1)))return;
      if(subject&&score<0)subjectLock.clear();
      // Skip full-frame copies while both inexpensive lookup paths are busy.
      if(subject&&!manual&&(detecting||performance.now()-lastSubjectCheck<subjectCheckCadenceMs)&&
        (!readCode||checkingBarcode||performance.now()-lastBarcodeCheck<700))return;
      frame=snapshotCanvas(video);
      candidate={code:checking?undefined:readCode?.(frame),signature,quality};
      if(!subject&&reviewTimer&&score>=0&&score>(best?.score??-1))best={frame,candidate:{...candidate},score};
      if(checking)return;
    }catch{onStatus('capture_failed');return;}
    if(!subject){capture(frame,candidate,score,manual);return;}
    const at=performance.now();
    const code=candidate.code;
    if(code&&!checkingBarcode&&at-lastBarcodeCheck>=700&&(codeChecks.get(code)??0)<=at){
      checkingBarcode=true;
      lastBarcodeCheck=at;
      for(const [prior,expires] of codeChecks)if(expires<=at)codeChecks.delete(prior);
      codeChecks.set(code,at+30_000);
      void subject.verifyCode(code,scanDeadline(signal,3000)).then(lookup=>{
        // A random UPC or QR code must never freeze an unmatched camera frame.
        if(lookup&&(lookup.confidence==='exact'&&lookup.matches.length||lookup.pending)&&!signal.aborted)
          capture(frame,{...candidate,exactLookup:lookup},score,manual);
      }).catch(()=>{}).finally(()=>{checkingBarcode=false;});
      return;
    }
    if(score<0){
      onStatus((candidate.quality?.brightness??128)<20?'low_light':
        (candidate.quality?.brightness??128)>238?'glare':'subject_searching');
      return;
    }
    if(detecting||(!manual&&at-lastSubjectCheck<subjectCheckCadenceMs))return;
    detecting=true;
    lastSubjectCheck=at;
    void subject.presence(frame,signal).then(result=>{
      if(signal.aborted||checking||reviewing||!hasLiveFrame()||!canSample())return;
      if(result!=='shoe'){
        subjectLock.clear();
        onStatus(result==='unavailable'?'subject_unavailable':result==='loading'?'subject_loading':'subject_searching');
        return;
      }
      if(!subjectLock.observe(candidate.signature,true,at,manual)){onStatus('subject_steady');return;}
      capture(frame,{...candidate,code:undefined},score,manual);
    }).catch(()=>{if(!signal.aborted){subjectLock.clear();onStatus('subject_unavailable');}}).finally(()=>{detecting=false;});
  };
  const timer=window.setInterval(()=>sample(),scanCadenceMs);
  const stop=()=>{
    window.clearInterval(timer);
    resetReview();
    subjectLock.clear();
  };
  signal.addEventListener('abort',stop,{once:true});
  if(signal.aborted)stop();
  else sample();
  return ()=>sample(true);
}
