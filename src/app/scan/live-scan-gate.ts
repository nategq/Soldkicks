export type ScanFingerprint=readonly number[];
export type LiveScanCandidate={code?:string;signature:ScanFingerprint};
const difference=(a:ScanFingerprint,b:ScanFingerprint)=>a.length===b.length&&a.length?
  a.reduce((sum,value,i)=>sum+Math.abs(value-b[i]),0)/a.length:Infinity;

export function liveScanGate(previous?:LiveScanCandidate){
  let blocked=previous;
  let last:ScanFingerprint|undefined;
  let lastInspected:ScanFingerprint|undefined;
  let nextFrameAt=0;
  let retries:number[]=[];
  const triedCodes=new Map<string,number>();
  return ({code,signature}:LiveScanCandidate,now:number):boolean=>{
    const still=Boolean(last&&difference(last,signature)<11);
    last=signature;
    if(blocked){
      if(code&&code!==blocked.code) blocked=undefined;
      else if(code&&code===blocked.code) return false;
      else if(difference(blocked.signature,signature)<16) return false;
      else blocked=undefined;
    }
    retries=retries.filter(time=>now-time<60_000);
    if(retries.length>=6)return false;
    if(code){
      if((triedCodes.get(code)??0)>now)return false;
      // Only keep recent entries. Reading a known code must not repeatedly hit the API.
      for(const [key,expires] of triedCodes)if(expires<=now)triedCodes.delete(key);
      triedCodes.set(code,now+45_000);
    }else{
      if(!still||now<nextFrameAt||!signature.length)return false;
      const light=signature.reduce((sum,value)=>sum+value,0)/signature.length;
      if(light<15||light>243||Math.max(...signature)-Math.min(...signature)<18)return false;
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
