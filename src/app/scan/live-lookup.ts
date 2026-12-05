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
  signal:AbortSignal,lookup:LookupRequest=fetchScanCatalog){
  let code=candidate.code;
  let size:string|undefined;
  let result:ScanLookup|undefined;
  let embedding:number[]|undefined;
  if(!code){
    const labelSignal=scanDeadline(signal,8000);
    const label=await whileScanning(readLocalLabelDetails(photo,labelSignal),labelSignal);
    code=label?.styleCode;
    size=label?.sizeTag;
  }
  if(!signal.aborted&&code)result=await lookup({code},signal);
  if(!result?.matches.length&&(await catalog)?.visualAvailable===true&&!signal.aborted){
    embedding=await whileScanning(clipEmbedding(photo,signal),signal);
    if(embedding&&!signal.aborted)result=await lookup({embedding},signal);
  }
  return {result:result??await catalog,code,size,embedding};
}

// Both full-screen cameras use this waterfall. Legacy uploaded stills and the
// Live Studio snapshot keep their existing authenticated route.
export async function inspectAutomaticScan(photo:File,candidate:LiveScanCandidate,catalog:Promise<ScanLookup|undefined>,
  localSignal:AbortSignal,cameraSignal:AbortSignal,
  tryVision:(photo:File,catalog:ScanLookup|undefined,signal:AbortSignal)=>Promise<ScanLookup|undefined>){
  const result=await inspectLiveScan(photo,candidate,catalog,localSignal);
  if(result.result?.matches.length||localSignal.aborted||cameraSignal.aborted||result.code||result.size)return result;
  const vision=await tryVision(photo,await catalog,cameraSignal);
  return vision?.matches.length?{...result,result:vision}:result;
}
