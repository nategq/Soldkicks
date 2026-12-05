import {sizeTagFromLabel} from '@/lib/smartscan-size';
import {scanImageTypes} from '@/lib/smartscan';

export const maxLocalPhotoBytes=12*1024*1024;

export function validLocalSneakerPhoto(file:File){
  return file.size>0&&file.size<=maxLocalPhotoBytes&&scanImageTypes.some(type=>type===file.type);
}

// Reject links and contact/vCard QR payloads instead of submitting them as codes.
export function catalogBarcode(value:string){
  const code=value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9 ._-]{1,79}$/.test(code)?code:undefined;
}

export function snapshotCanvas(preview:HTMLVideoElement){
  if(!preview.videoWidth||!preview.videoHeight||preview.readyState<2) throw new Error('Wait for the camera preview and try again.');
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,1024/Math.max(preview.videoWidth,preview.videoHeight));
  canvas.width=Math.max(1,Math.round(preview.videoWidth*scale));
  canvas.height=Math.max(1,Math.round(preview.videoHeight*scale));
  const context=canvas.getContext('2d');
  if(!context) throw new Error('This browser could not capture the camera frame.');
  context.drawImage(preview,0,0,canvas.width,canvas.height);
  return canvas;
}

export async function takeSneakerPhoto(canvas:HTMLCanvasElement){
  const photo=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.82));
  if(!photo)throw new Error('This browser could not save the camera frame.');
  return new File([photo],'soldkicks-scan.jpg',{type:'image/jpeg'});
}

// Optional photo identification can share an explicitly approved image only
// after exporting pixels locally. Original metadata and file names never leave.
export async function prepareVisionPhoto(photo:File,signal:AbortSignal){
  if(signal.aborted)return;
  const url=URL.createObjectURL(photo);
  const image=new Image();
  try{
    image.src=url;
    const ready=await whileScanning(image.decode().then(()=>true),signal);
    if(!ready||!image.naturalWidth||!image.naturalHeight)return;
    const scale=Math.min(1,768/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const context=canvas.getContext('2d');
    if(!context)return;
    context.fillStyle='#ffffff';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,0,0,canvas.width,canvas.height);
    for(const quality of [.82,.68]){
      if(signal.aborted)return;
      const blob=await whileScanning(new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',quality)),signal);
      if(blob?.type==='image/jpeg'&&blob.size>0&&blob.size<=240*1024)
        return new File([blob],'soldkicks-scan.jpg',{type:'image/jpeg'});
    }
  }catch{return;}
  finally{URL.revokeObjectURL(url);}
}

export async function readLocalBarcode(photo:File){
  const url=URL.createObjectURL(photo);
  try{
    const {BrowserMultiFormatReader}=await import('@zxing/browser');
    return catalogBarcode((await new BrowserMultiFormatReader().decodeFromImageUrl(url)).getText());
  }catch{return undefined;}
  finally{URL.revokeObjectURL(url);}
}

export function catalogStyleFromLabel(text:string){
  const label=text.toUpperCase().replace(/[–—]/g,'-');
  const named=label.match(/\b(?:STYLE(?:\s*(?:CODE|NO\.?))?|SKU|ART(?:ICLE)?\.?|MODEL)\s*[:#]?\s*([A-Z0-9][A-Z0-9._-]{2,29})/);
  if(named&&/\d/.test(named[1])) return catalogBarcode(named[1]);
  // Common compact product styles. Do not send the raw OCR text or phone/QR links.
  const compact=label.match(/\b(?:[A-Z]{1,4}\d{4,7}(?:-\d{3})?|\d{6}-\d{3}|[A-Z]{1,3}\d{3,5}[A-Z]{1,4})\b/);
  return compact?catalogBarcode(compact[0]):undefined;
}

export async function readLocalLabelDetails(photo:File,signal:AbortSignal){
  try{
    const {createWorker}=await import('tesseract.js');
    if(signal.aborted)return undefined;
    const worker=await createWorker('eng');
    const stop=()=>{void worker.terminate().catch(()=>{});};
    signal.addEventListener('abort',stop,{once:true});
    try{
      if(signal.aborted)return undefined;
      const text=(await worker.recognize(photo)).data.text;
      return {styleCode:catalogStyleFromLabel(text),sizeTag:sizeTagFromLabel(text)};
    }finally{
      signal.removeEventListener('abort',stop);
      await worker.terminate().catch(()=>{});
    }
  }catch{return undefined;}
}

// Return promptly if the user closes the camera or a device-side model times out.
export async function whileScanning<T>(work:Promise<T>,signal:AbortSignal):Promise<T|undefined>{
  if(signal.aborted){void work.catch(()=>{});return undefined;}
  let cancel:()=>void=()=>{};
  const aborted=new Promise<undefined>(resolve=>{cancel=()=>resolve(undefined);signal.addEventListener('abort',cancel,{once:true});});
  try{return await Promise.race([work,aborted]);}
  finally{signal.removeEventListener('abort',cancel);}
}
