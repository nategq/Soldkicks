export type ScanFingerprint=readonly number[];
import type {LocalLabel} from './local-camera';
import type {ScanLookup} from './live-lookup';

export type LiveScanCandidate={
  code?:string;signature:ScanFingerprint;quality?:FrameQuality;exactLookup?:ScanLookup;
  label?:Promise<LocalLabel|undefined>;crop?:Promise<File|undefined>;
};
export type FrameQuality={brightness:number;sharpness:number;contrast:number};
export const scanCadenceMs=400;
export const scanCropFraction=.72;
export function scanCropRect(width:number,height:number){
  return {x:width*(1-scanCropFraction)/2,y:height*(1-scanCropFraction)/2,width:width*scanCropFraction,height:height*scanCropFraction};
}

export function measureScanFrame(luma:Uint8Array,width:number,height:number):FrameQuality{
  if(width<3||height<3||luma.length!==width*height)return {brightness:0,sharpness:0,contrast:0};
  let total=0,min=255,max=0,sum=0,squared=0,count=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x;
    const value=luma[i];
    total+=value;
    min=Math.min(min,value);
    max=Math.max(max,value);
    if(x===0||y===0||x===width-1||y===height-1)continue;
    const laplace=4*value-luma[i-1]-luma[i+1]-luma[i-width]-luma[i+width];
    sum+=laplace;
    squared+=laplace*laplace;
    count++;
  }
  return {brightness:total/luma.length,sharpness:squared/count-(sum/count)**2,contrast:max-min};
}

export function usableScanFrame({brightness,sharpness,contrast}:FrameQuality){
  return brightness>=20&&brightness<=238&&contrast>=24&&sharpness>=35;
}
const difference=(a:ScanFingerprint,b:ScanFingerprint)=>a.length===b.length&&a.length?
  a.reduce((sum,value,i)=>sum+Math.abs(value-b[i]),0)/a.length:Infinity;

export function liveScanGate(previous?:LiveScanCandidate){
  let blocked=previous;
  let last:ScanFingerprint|undefined;
  let lastInspected:ScanFingerprint|undefined;
  let nextFrameAt=0;
  let retries:number[]=[];
  const triedCodes=new Map<string,number>();
  return ({code,signature,quality}:LiveScanCandidate,now:number,manual=false):boolean=>{
    const still=Boolean(last&&difference(last,signature)<11);
    last=signature;
    if(blocked){
      if(code&&code!==blocked.code) blocked=undefined;
      else if(code&&code===blocked.code) return false;
      else if(difference(blocked.signature,signature)<16) return false;
      else blocked=undefined;
    }
    // A decoded barcode and a usable full frame need no second sample. For
    // marginal frames wait only for steadiness, and skip effectively blank frames.
    const usable=quality&&usableScanFrame(quality);
    const marginal=quality&&quality.brightness>=15&&quality.brightness<=245&&quality.contrast>=12&&quality.sharpness>=8;
    retries=retries.filter(time=>now-time<60_000);
    if(retries.length>=6)return false;
    if(code){
      if((triedCodes.get(code)??0)>now)return false;
      // Only keep recent entries. Reading a known code must not repeatedly hit the API.
      for(const [key,expires] of triedCodes)if(expires<=now)triedCodes.delete(key);
      triedCodes.set(code,now+45_000);
    }else{
      if(now<nextFrameAt||!signature.length||(!manual&&!usable&&(!still||(quality&&!marginal))))return false;
      const light=signature.reduce((sum,value)=>sum+value,0)/signature.length;
      if(!manual&&!quality&&(light<15||light>243||Math.max(...signature)-Math.min(...signature)<18))return false;
      if(lastInspected&&difference(lastInspected,signature)<10&&now<nextFrameAt+9_000)return false;
      lastInspected=signature;
    }
    retries.push(now);
    nextFrameAt=now+5_000;
    return true;
  };
}

// Link camera shutdown and a deadline without relying on the newer AbortSignal.any API.
export function scanDeadline(parent:AbortSignal,ms:number):AbortSignal{
  if(parent.aborted)return parent;
  const controller=new AbortController();
  const cancel=()=>controller.abort(parent.reason);
  const timer=setTimeout(()=>controller.abort(new DOMException('Scan took too long','TimeoutError')),ms);
  controller.signal.addEventListener('abort',()=>{
    clearTimeout(timer);
    parent.removeEventListener('abort',cancel);
  },{once:true});
  parent.addEventListener('abort',cancel,{once:true});
  return controller.signal;
}
