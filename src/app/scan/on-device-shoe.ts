// The worker sees only a small local frame. It does not accept URLs or send media.
type PresenceState='idle'|'loading'|'ready'|'unavailable';
type WorkerResult={type:'ready'|'error'}|{type:'result';id:number;shoe:boolean};
type Pending={id:number;finish:(value:boolean|undefined)=>void;timer:ReturnType<typeof setTimeout>};
const workerPath='/smartscan-models/shoe-presence-v1/shoe-presence.worker.mjs';
const side=224;
let state:PresenceState='idle';
let worker:Worker|undefined;
let pending:Pending|undefined;
let startupTimer:ReturnType<typeof setTimeout>|undefined;
let cooldownUntil=0;
let sequence=0;

export const shoePresenceState=()=>state;

function complete(value:boolean|undefined){
  const sample=pending;
  pending=undefined;
  if(sample){clearTimeout(sample.timer);sample.finish(value);}
}
function unavailable(){
  state='unavailable';
  cooldownUntil=Date.now()+60_000;
  clearTimeout(startupTimer);
  worker?.terminate();
  worker=undefined;
  complete(undefined);
}
export function primeShoePresence(){
  if(worker||state==='unavailable'&&Date.now()<cooldownUntil)return;
  if(typeof Worker==='undefined'||typeof window==='undefined'){unavailable();return;}
  state='loading';
  try{
    const instance=new Worker(workerPath,{type:'module',name:'SoldKicks shoe presence'});
    worker=instance;
    startupTimer=setTimeout(unavailable,40_000);
    instance.onerror=()=>{if(worker===instance)unavailable();};
    instance.onmessageerror=()=>{if(worker===instance)unavailable();};
    instance.onmessage=({data}:MessageEvent<WorkerResult>)=>{
      if(worker!==instance||!data)return;
      if(data.type==='ready'){
        clearTimeout(startupTimer);
        state='ready';
      }else if(data.type==='error'){
        unavailable();
      }else if(data.type==='result'&&data.id===pending?.id){
        complete(typeof data.shoe==='boolean'?data.shoe:undefined);
      }
    };
  }catch{unavailable();}
}

// MobileNet's pinned processor scales the shortest edge to 256, then uses
// a 224px center crop. This internal crop changes neither preview nor capture.
export function shoeInferenceCrop(width:number,height:number){
  const crop=Math.min(width,height)*(224/256);
  return {x:(width-crop)/2,y:(height-crop)/2,crop};
}

export async function checkShoePresence(frame:HTMLCanvasElement,signal:AbortSignal):Promise<boolean|undefined>{
  if(signal.aborted)return;
  primeShoePresence();
  if(!worker||state!=='ready'||pending||!frame.width||!frame.height)return;
  let pixels:Uint8ClampedArray;
  try{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=side;
    const context=canvas.getContext('2d',{willReadFrequently:true});
    if(!context)return;
    const {x,y,crop}=shoeInferenceCrop(frame.width,frame.height);
    context.drawImage(frame,x,y,crop,crop,0,0,side,side);
    pixels=context.getImageData(0,0,side,side).data;
  }catch{return;}
  if(signal.aborted)return;
  const instance=worker;
  return new Promise(resolve=>{
    const id=++sequence;
    const abort=()=>resolve(undefined);
    const finish=(value:boolean|undefined)=>{
      signal.removeEventListener('abort',abort);
      resolve(signal.aborted?undefined:value);
    };
    signal.addEventListener('abort',abort,{once:true});
    // Abort publishes no stale result but keeps the worker single-flight until
    // the in-progress operation finishes or its hard timeout tears it down.
    pending={id,finish,timer:setTimeout(unavailable,2800)};
    try{instance.postMessage({type:'classify',id,pixels},[pixels.buffer]);}
    catch{unavailable();}
  });
}

export async function inspectShoePresence(frame:HTMLCanvasElement,signal:AbortSignal):Promise<'shoe'|'other'|'loading'|'unavailable'>{
  const present=await checkShoePresence(frame,signal);
  return present===true?'shoe':present===false?'other':shoePresenceState()==='unavailable'?'unavailable':'loading';
}
