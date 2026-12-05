import {clipEmbedding,primeClip} from '@/lib/smartscan-local';
import {readLocalLabelDetails,whileScanning} from './local-camera';
import {scanDeadline,type LiveScanCandidate} from './live-scan-gate';

export type ScanMatch={
  id:string;brand:string|null;model:string|null;colorway:string|null;styleCode:string|null;retailPrice:number|null;
  description:string|null;referencePhotoUrl?:string;releaseId?:string;source:string;verificationToken?:string;
};
export type ScanLookup={
  matches:ScanMatch[];confidence?:'exact'|'possible'|null;verificationToken?:string;visualAvailable?:boolean;visionAvailable?:boolean;
};
type LookupRequest=(body:object,signal:AbortSignal)=>Promise<ScanLookup>;

export async function fetchScanCatalog(body:object,signal:AbortSignal):Promise<ScanLookup>{
  const response=await fetch('/api/smartscan/public',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw new Error(response.status===429?'Too many lookups right now. Please try again in a few minutes.':
    typeof data?.error==='string'?data.error:'SmartScan could not finish that lookup. Try again.');
  return data;
}

export function loadLiveScanCatalog(signal:AbortSignal){
  return fetchScanCatalog({},scanDeadline(signal,8000)).then(catalog=>{
    if(catalog.visualAvailable&&!signal.aborted)primeClip();
    return catalog;
  }).catch(()=>undefined);
}

export async function inspectLiveScan(photo:File,candidate:LiveScanCandidate,catalog:Promise<ScanLookup|undefined>,
  signal:AbortSignal,lookup:LookupRequest=fetchScanCatalog,takeFullFramePass?:()=>boolean){
  let code=candidate.code;
  let size:string|undefined;
  let result:ScanLookup|undefined;
  let embedding:number[]|undefined;
  if(!signal.aborted&&code)result=await lookup({code},signal);
  if(result?.matches.length)return {result,code,size,embedding};
  // Start the on-device visual pass alongside OCR. A slow/illegible label
  // must not exhaust the entire appearance budget on a mobile device.
  const visual=(async()=>{
    if((await catalog)?.visualAvailable!==true||signal.aborted)return undefined;
    return whileScanning(clipEmbedding(photo,signal),signal);
  })().catch(()=>undefined);
  if(!code){
    const labelSignal=scanDeadline(signal,8000);
    const label=await whileScanning(readLocalLabelDetails(photo,labelSignal),labelSignal);
    code=label?.styleCode;
    size=label?.sizeTag;
    if(!signal.aborted&&code)result=await lookup({code},signal);
  }
  if(!result?.matches.length&&!signal.aborted){
    embedding=await visual;
    if(embedding&&!signal.aborted)result=await lookup({embedding},signal);
    // Keep existing reference compatibility: try the original transform first.
    // A failed visual match can retry with all pixels, but never weaken the
    // server's confidence threshold or add an unbounded loop.
    if(embedding&&!result?.matches.length&&!signal.aborted&&takeFullFramePass?.()){
      const whole=await whileScanning(clipEmbedding(photo,signal,true),signal);
      if(whole&&!signal.aborted){
        result=await lookup({embedding:whole},signal);
        if(result.matches.length)embedding=whole;
      }
    }
  }
  return {result:result??await catalog,code,size,embedding};
}

// All roles, including Studio on a borrowed broadcast feed, use this waterfall.
export async function inspectAutomaticScan(photo:File,candidate:LiveScanCandidate,catalog:Promise<ScanLookup|undefined>,
  localSignal:AbortSignal,cameraSignal:AbortSignal,
  tryVision:(photo:File,catalog:ScanLookup|undefined,signal:AbortSignal)=>Promise<ScanLookup|undefined>,takeFullFramePass?:()=>boolean){
  const result=await inspectLiveScan(photo,candidate,catalog,localSignal,fetchScanCatalog,takeFullFramePass);
  if(result.result?.matches.length||localSignal.aborted||cameraSignal.aborted||result.code||result.size)return result;
  const vision=await tryVision(photo,await catalog,cameraSignal);
  return vision?.matches.length?{...result,result:vision}:result;
}
