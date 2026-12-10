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
  const lookupWithinDeadline=async(body:object)=>{
    try{return await lookup(body,signal);}
    catch(error){
      if(signal.aborted&&error instanceof DOMException&&['AbortError','TimeoutError'].includes(error.name))return undefined;
      throw error;
    }
  };
  let code=candidate.code;
  let result:ScanLookup|undefined;
  let embedding:number[]|undefined;
  if(!signal.aborted&&code){
    onStage?.('Barcode detected. Matching catalog');
    result=await lookupWithinDeadline({code});
  }
  if(result?.matches.length)return {result,code,size:undefined,embedding};
  // Start the on-device visual pass alongside OCR. A slow/illegible label
  // must not exhaust the entire appearance budget on a mobile device.
  const visual=(async()=>{
    if((await catalog)?.visualAvailable!==true||signal.aborted)return undefined;
    // Preserve all visible pixels for live detection. The consent-only crop
    // is deliberately separate and must not delay on-device matching.
    return whileScanning(clipEmbedding(photo,signal,Boolean(candidate.label)),signal);
  })().catch(()=>undefined);
  // Live OCR starts at capture. Bound the time it can hold up a loose-shoe
  // match while keeping the longer budget for a deliberate label photo.
  const labelSignal=scanDeadline(signal,candidate.label?4000:8000);
  let resolvedLabel:Awaited<LiveScanCandidate['label']>;
  let visualGraceTimer:ReturnType<typeof setTimeout>|undefined;
  const pendingLabel=(candidate.label?whileScanning(candidate.label,labelSignal)
    :whileScanning(readLocalLabelDetails(photo,labelSignal),labelSignal)).then(value=>{
      resolvedLabel=value;
      return value;
    });
  type EarlyVisual={embedding:number[];lookup:ScanLookup|undefined}|{error:unknown};
  // A live frame without a decoded barcode is usually a loose shoe. Start its
  // lookup as soon as CLIP is ready, not after the OCR timeout. Deliberate
  // label photos and frames with a barcode retain the exact-first waterfall.
  const earlyVisual=candidate.label&&!code?(async():Promise<EarlyVisual|undefined>=>{
    const vector=await visual;
    if(!vector||signal.aborted||resolvedLabel?.styleCode)return undefined;
    return {embedding:vector,lookup:await lookupWithinDeadline({embedding:vector})};
  })().catch((error:unknown):EarlyVisual=>({error})):undefined;
  if(earlyVisual){
    const first=await Promise.race([pendingLabel.then(()=>undefined),earlyVisual]);
    if(first&&'lookup' in first&&first.lookup?.confidence==='possible'&&first.lookup.matches[0]?.source==='catalog'){
      // Honor a label that is already readable or becomes available just as
      // the visual match lands. An unreadable label must not delay the card.
      try{
        await whileScanning(Promise.race([pendingLabel,new Promise<void>(resolve=>{
          visualGraceTimer=setTimeout(resolve,180);
        })]),signal);
      }finally{clearTimeout(visualGraceTimer);}
      if(!signal.aborted&&!resolvedLabel?.styleCode)
        return {result:first.lookup,code,size:resolvedLabel?.sizeTag,embedding:first.embedding};
    }
  }
  const label=await pendingLabel;
  const style=label?.styleCode;
  const size=label?.sizeTag;
  if(!signal.aborted&&style&&style!==code&&!result?.ambiguousCode){
    onStage?.('Style code detected. Matching catalog');
    result=await lookupWithinDeadline({code:style});
  }
  code=style??code;
  if(result?.ambiguousCode)return {result,code,size,embedding};
  if(!result?.matches.length&&!signal.aborted){
    embedding=await visual;
    if(embedding&&!signal.aborted){
      const completed=await earlyVisual;
      if(completed&&'error' in completed)throw completed.error;
      result=completed?.lookup??await lookupWithinDeadline({embedding});
    }
    // Try the alternate transform only on a miss: standard for live frames
    // to match older catalog vectors, aspect-preserving for manual photos.
    if(embedding&&!result?.matches.length&&!signal.aborted&&takeFullFramePass?.()){
      const whole=await whileScanning(clipEmbedding(photo,signal,!candidate.label),signal);
      if(whole&&!signal.aborted){
        const wider=await lookupWithinDeadline({embedding:whole});
        if(wider&&(wider.matches.length||(!result?.alternatives?.length&&wider.alternatives?.length))){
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
  const availability=await catalog;
  const freeVision=Boolean(availability?.visionAvailable&&availability.verificationToken);
  // Warm catalog matches still win. A cold local model gets a bounded head
  // start on live loose shoes when the free fallback is available.
  const signal=candidate.label&&!candidate.code&&freeVision?scanDeadline(localSignal,8000):localSignal;
  const result=await inspectLiveScan(photo,candidate,catalog,signal,fetchScanCatalog,takeFullFramePass,onStage);
  if(result.result?.matches.length||cameraSignal.aborted||result.result?.ambiguousCode||result.size||
      (signal.aborted&&(!freeVision||!candidate.label||result.code||signal.reason?.name!=='TimeoutError')))return result;
  const paid=signal.aborted?undefined:result.result?.paidVisionToken;
  if(!paid&&(!availability?.visionAvailable||!availability.verificationToken))return result;
  const crop=await candidate.crop;
  // Paid inference is offered only for the cropped loose-shoe camera capture.
  if((paid||candidate.crop)&&!crop)return result;
  onStage?.('Waiting for Gemini consent');
  const vision=await tryVision(crop??photo,paid?result.result:availability,cameraSignal);
  return vision?.matches.length?{...result,result:{...vision,alternatives:result.result?.alternatives}}:result;
}
