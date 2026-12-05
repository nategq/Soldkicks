import {catalogBarcode,snapshotCanvas,takeSneakerPhoto} from './local-camera';
import {liveScanGate,type LiveScanCandidate} from './live-scan-gate';

function signature(frame:HTMLCanvasElement){
  const grid=document.createElement('canvas');
  grid.width=8;grid.height=8;
  const context=grid.getContext('2d',{willReadFrequently:true});
  if(!context)return [];
  context.drawImage(frame,0,0,8,8);
  const pixels=context.getImageData(0,0,8,8).data;
  return Array.from({length:64},(_,i)=>Math.round(.30*pixels[i*4]+.59*pixels[i*4+1]+.11*pixels[i*4+2]));
}

export function startLiveScan(video:HTMLVideoElement,signal:AbortSignal,
  onFrame:(photo:File,candidate:LiveScanCandidate)=>Promise<void>,previous?:LiveScanCandidate){
  const gate=liveScanGate(previous);
  let readCode:((frame:HTMLCanvasElement)=>string|undefined)|undefined;
  let checking=false;
  let lastVideoTime=-1;
  // Printed labels and visual checks must still run when the barcode decoder cannot load.
  void import('@zxing/browser').then(({BrowserMultiFormatReader})=>{
    if(signal.aborted)return;
    const reader=new BrowserMultiFormatReader();
    readCode=frame=>{
      try{return catalogBarcode(reader.decodeFromCanvas(frame).getText());}
      catch{return undefined;}
    };
  }).catch(()=>{});
  const timer=window.setInterval(()=>{
    if(signal.aborted||checking||document.hidden||video.paused||video.readyState<2||video.currentTime===lastVideoTime)return;
    lastVideoTime=video.currentTime;
    let frame:HTMLCanvasElement;
    let candidate:LiveScanCandidate;
    try{
      frame=snapshotCanvas(video);
      candidate={code:readCode?.(frame),signature:signature(frame)};
    }catch{return;}
    if(!gate(candidate,performance.now()))return;
    checking=true;
    void takeSneakerPhoto(frame).then(file=>{
      if(!signal.aborted)return onFrame(file,candidate);
    }).catch(()=>{}).finally(()=>{checking=false;});
  },700);
  signal.addEventListener('abort',()=>window.clearInterval(timer),{once:true});
  if(signal.aborted)window.clearInterval(timer);
}
