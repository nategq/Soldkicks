import {catalogBarcode,focusCrop,localLabelReader,snapshotCanvas,takeSneakerPhoto} from './local-camera';
import {liveScanGate,measureScanFrame,scanCadenceMs,usableScanFrame,type LiveScanCandidate} from './live-scan-gate';

export function startLiveScan(video:HTMLVideoElement,signal:AbortSignal,
  onFrame:(photo:File,candidate:LiveScanCandidate)=>Promise<void>,previous?:LiveScanCandidate,
  readLabel=localLabelReader(signal)){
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
  // Printed labels and visual checks still run when the barcode decoder cannot load.
  void import('@zxing/browser').then(({BrowserMultiFormatReader})=>{
    if(signal.aborted)return;
    const reader=new BrowserMultiFormatReader();
    readCode=frame=>{
      try{return catalogBarcode(reader.decodeFromCanvas(frame).getText());}
      catch{return undefined;}
    };
  }).catch(()=>{});
  const timer=window.setInterval(()=>{
    if(!context||signal.aborted||checking||document.hidden||video.paused||video.readyState<2||video.currentTime===lastVideoTime)return;
    lastVideoTime=video.currentTime;
    let frame:HTMLCanvasElement;
    let candidate:LiveScanCandidate;
    try{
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
      if(!usableScanFrame(quality)){
        gate({signature,quality},performance.now());
        return;
      }
      frame=snapshotCanvas(video);
      candidate={code:readCode?.(frame),signature,quality};
    }catch{return;}
    if(!gate(candidate,performance.now()))return;
    checking=true;
    candidate.label=readLabel(frame);
    candidate.crop=focusCrop(frame).catch(()=>undefined);
    void takeSneakerPhoto(frame).then(file=>{
      if(!signal.aborted)return onFrame(file,candidate);
    }).catch(()=>{}).finally(()=>{checking=false;});
  },scanCadenceMs);
  signal.addEventListener('abort',()=>window.clearInterval(timer),{once:true});
  if(signal.aborted)window.clearInterval(timer);
}
