import {clipEmbedding,primeClip} from '@/lib/smartscan-local';
import {readLocalLabelDetails,whileScanning} from './local-camera';
import {scanDeadline,type LiveScanCandidate} from './live-scan-gate';
import {readScanJson} from './scan-http';

export type ScanMatch={
  id:string;brand:string|null;model:string|null;colorway:string|null;styleCode:string|null;retailPrice:number|null;
  description:string|null;referencePhotoUrl?:string;releaseId?:string;source:string;verificationToken?:string;
};
export type ScanLookup={
  matches:ScanMatch[];alternatives?:ScanMatch[];ambiguousCode?:boolean;confidence?:'exact'|'possible'|null;verificationToken?:string;visualAvailable?:boolean;visionAvailable?:boolean;paidVisionToken?:string;startupError?:string;
};
type ScanStage='Matching catalog'|'Barcode detected. Matching catalog'|'Style code detected. Matching catalog'|'Waiting for Gemini consent';
type LookupRequest=(body:object,signal:AbortSignal)=>Promise<ScanLookup>;

export async function fetchScanCatalog(body:object,signal:AbortSignal):Promise<ScanLookup>{
  const response=await fetch('/api/smartscan/public',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
  return readScanJson<ScanLookup>(response,'Matching catalog');
}

export function loadLiveScanCatalog(signal:AbortSignal){
  return fetchScanCatalog({},scanDeadline(signal,8000)).then(catalog=>{
    if(catalog.visualAvailable&&!signal.aborted)primeClip();
    return catalog;
  }).catch((error:unknown)=>signal.aborted?undefined:{
    matches:[],startupError:error instanceof Error?error.message:'Could not reach SmartScan. Check your connection.',
  });
}

export async function inspectLiveScan(photo:File,candidate:LiveScanCandidate,catalog:Promise<ScanLookup|undefined>,
  signal:AbortSignal,lookup:LookupRequest=fetchScanCatalog,takeFullFramePass?:()=>boolean,onStage?:(stage:ScanStage)=>void){
  let code=candidate.code;
  let result:ScanLookup|undefined;
  let embedding:number[]|undefined;
  if(!signal.aborted&&code){
    onStage?.('Barcode detected. Matching catalog');
    result=await lookup({code},signal);
  }
  if(result?.matches.length)return {result,code,size:undefined,embedding};
  // Start the on-device visual pass alongside OCR. A slow/illegible label
  // must not exhaust the entire appearance budget on a mobile device.
  const visual=(async()=>{
    if((await catalog)?.visualAvailable!==true||signal.aborted)return undefined;
    const crop=await candidate.crop;
    // A failed camera crop should not substitute the whole retail shelf.
    if(candidate.crop&&!crop)return undefined;
    return whileScanning(clipEmbedding(crop??photo,signal),signal);
  })().catch(()=>undefined);
  // Live OCR starts at capture. Bound the time it can hold up a loose-shoe
  // match while keeping the longer budget for a deliberate label photo.
  const labelSignal=scanDeadline(signal,candidate.label?4000:8000);
  const label=candidate.label?await whileScanning(candidate.label,labelSignal)
    :await whileScanning(readLocalLabelDetails(photo,labelSignal),labelSignal);
  const style=label?.styleCode;
  const size=label?.sizeTag;
  if(!signal.aborted&&style&&style!==code&&!result?.ambiguousCode){
    onStage?.('Style code detected. Matching catalog');
    result=await lookup({code:style},signal);
  }
  code=style??code;
  if(result?.ambiguousCode)return {result,code,size,embedding};
  if(!result?.matches.length&&!signal.aborted){
    embedding=await visual;
    if(embedding&&!signal.aborted)result=await lookup({embedding},signal);
    // Keep existing reference compatibility: try the original transform first.
    // A failed visual match can retry with all pixels inside the viewfinder, but never weaken the
    // server's confidence threshold or add an unbounded loop.
    if(embedding&&!result?.matches.length&&!signal.aborted&&takeFullFramePass?.()){
      // Preserve the whole viewfinder area, including the ends of a wide shoe.
      const frame=(await candidate.crop)??photo;
      const whole=await whileScanning(clipEmbedding(frame,signal,true),signal);
      if(whole&&!signal.aborted){
        const wider=await lookup({embedding:whole},signal);
        if(wider.matches.length||(!result?.alternatives?.length&&wider.alternatives?.length)){
          result=wider;
          embedding=whole;
        }
      }
    }
  }
  const initial=result??await catalog;
  if(initial?.startupError&&!signal.aborted)throw new Error(initial.startupError);
  return {result:initial,code,size,embedding};
}

// All roles, including Studio on a borrowed broadcast feed, use this waterfall.
export async function inspectAutomaticScan(photo:File,candidate:LiveScanCandidate,catalog:Promise<ScanLookup|undefined>,
  localSignal:AbortSignal,cameraSignal:AbortSignal,
  tryVision:(photo:File,catalog:ScanLookup|undefined,signal:AbortSignal)=>Promise<ScanLookup|undefined>,takeFullFramePass?:()=>boolean,
  onStage?:(stage:ScanStage)=>void){
  onStage?.('Matching catalog');
  const result=await inspectLiveScan(photo,candidate,catalog,localSignal,fetchScanCatalog,takeFullFramePass,onStage);
  if(result.result?.matches.length||localSignal.aborted||cameraSignal.aborted||result.result?.ambiguousCode||result.size)return result;
  const availability=await catalog;
  const paid=result.result?.paidVisionToken;
  if(!paid&&(!availability?.visionAvailable||!availability.verificationToken))return result;
  const crop=await candidate.crop;
  // Paid inference is offered only for the cropped loose-shoe camera capture.
  if((paid||candidate.crop)&&!crop)return result;
  onStage?.('Waiting for Gemini consent');
  const vision=await tryVision(crop??photo,paid?result.result:availability,cameraSignal);
  return vision?.matches.length?{...result,result:{...vision,alternatives:result.result?.alternatives}}:result;
}
