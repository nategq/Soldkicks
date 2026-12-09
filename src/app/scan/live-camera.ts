import {catalogBarcode,focusCrop,localLabelReader,snapshotCanvas,takeSneakerPhoto,whileScanning} from './local-camera';
import {liveScanGate,measureScanFrame,scanCadenceMs,scanCropRect,scanDeadline,usableScanFrame,type LiveScanCandidate} from './live-scan-gate';

export type LiveScanStatus='quality'|'low_light'|'glare'|'capturing'|'capturing_barcode'|'capture_failed'|'preview_unavailable'|'wait';

export function startLiveScan(video:HTMLVideoElement,signal:AbortSignal,
  onFrame:(photo:File,candidate:LiveScanCandidate)=>Promise<void>,previous?:LiveScanCandidate,
  readLabel=localLabelReader(signal),onStatus:(status:LiveScanStatus)=>void=()=>{},canSample=()=>true){
  const gate=liveScanGate(previous);
  let readCode:((frame:HTMLCanvasElement)=>string|undefined)|undefined;
  let checking=false;
  let lastVideoTime=-1;
  const grid=document.createElement('canvas');
  const side=96;
  const cell=side/8;
  grid.width=grid.height=side;
  const context=grid.getContext('2d',{willReadFrequently:true});
  const luma=new Uint8Array(side*side);
  const dialog=video.closest('dialog');
  const align=()=>{
    if(!dialog||!video.videoWidth||!video.videoHeight)return;
    const view=video.getBoundingClientRect();
    if(!view.width||!view.height)return;
    const box=dialog.getBoundingClientRect();
    const scale=Math.min(view.width/video.videoWidth,view.height/video.videoHeight);
    const width=video.videoWidth*scale;
    const height=video.videoHeight*scale;
    const crop=scanCropRect(width,height);
    dialog.style.setProperty('--scan-reticle-left',view.left-box.left+(view.width-width)/2+crop.x+'px');
    dialog.style.setProperty('--scan-reticle-top',view.top-box.top+(view.height-height)/2+crop.y+'px');
    dialog.style.setProperty('--scan-reticle-width',crop.width+'px');
    dialog.style.setProperty('--scan-reticle-height',crop.height+'px');
  };
  const resize=typeof ResizeObserver==='undefined'?undefined:new ResizeObserver(align);
  resize?.observe(video);
  video.addEventListener('resize',align);
  align();
  // Printed labels and visual checks still run when the barcode decoder cannot load.
  void import('@zxing/browser').then(({BrowserMultiFormatReader})=>{
    if(signal.aborted)return;
    const reader=new BrowserMultiFormatReader();
    readCode=frame=>{
      try{return catalogBarcode(reader.decodeFromCanvas(frame).getText());}
      catch{return undefined;}
    };
  }).catch(()=>{});
  const sample=(manual=false)=>{
    if(signal.aborted||!canSample())return;
    if(checking){if(manual)onStatus('wait');return;}
    if(!context||document.hidden||video.paused||video.readyState<2||!video.videoWidth||!video.videoHeight){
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
    try{
      const focus=scanCropRect(video.videoWidth,video.videoHeight);
      context.drawImage(video,focus.x,focus.y,focus.width,focus.height,0,0,side,side);
      const pixels=context.getImageData(0,0,side,side).data;
      const signature=Array<number>(64).fill(0);
      for(let y=0;y<side;y++)for(let x=0;x<side;x++){
        const i=y*side+x;
        const grey=Math.round(.30*pixels[i*4]+.59*pixels[i*4+1]+.11*pixels[i*4+2]);
        luma[i]=grey;
        signature[Math.floor(y/cell)*8+Math.floor(x/cell)]+=grey/(cell*cell);
      }
      const quality=measureScanFrame(luma,side,side);
      if(!manual&&!usableScanFrame(quality)){
        gate({signature,quality},performance.now());
        onStatus(quality.brightness<20?'low_light':quality.brightness>238?'glare':'quality');
        return;
      }
      frame=snapshotCanvas(video);
      candidate={code:readCode?.(frame),signature,quality};
    }catch{onStatus('capture_failed');return;}
    if(!gate(candidate,performance.now(),manual)){
      if(manual)onStatus('wait');
      return;
    }
    checking=true;
    onStatus(candidate.code?'capturing_barcode':'capturing');
    candidate.label=readLabel(frame);
    candidate.crop=focusCrop(frame).catch(()=>undefined);
    const photo=takeSneakerPhoto(frame);
    void whileScanning(photo,scanDeadline(signal,4000)).then(file=>{
      if(signal.aborted)return;
      if(!file){onStatus('capture_failed');return;}
      return onFrame(file,candidate);
    }).catch(()=>{if(!signal.aborted)onStatus('capture_failed');}).finally(()=>{checking=false;});
  };
  const timer=window.setInterval(()=>sample(),scanCadenceMs);
  const stop=()=>{
    window.clearInterval(timer);
    resize?.disconnect();
    video.removeEventListener('resize',align);
  };
  signal.addEventListener('abort',stop,{once:true});
  if(signal.aborted)stop();
  return ()=>sample(true);
}
