type Trail={document:string;depth:number};
type NativeEntry={url?:string|null;sameDocument?:boolean};
type NavigationHistory=EventTarget & {currentEntry:{index:number}|null;entries:()=>NativeEntry[]};

const trailKey='soldKicksTrail';
export const nativeNavigation=()=> (window as unknown as {navigation?:NavigationHistory}).navigation;
let activeDocument='';
let resetPending=false;

export function readTrailDepth(state:unknown,documentId:string):number {
  if(!documentId||!state||typeof state!=='object')return 0;
  const trail=(state as {[trailKey]?:Trail})[trailKey];
  return trail?.document===documentId&&Number.isSafeInteger(trail.depth)&&trail.depth>=0?trail.depth:0;
}

export function sameDocumentSteps(entries:readonly NativeEntry[],index:number,origin:string){
  if(!Number.isSafeInteger(index)||index<=0||index>=entries.length)return 0;
  let steps=0;
  for(let pos=index-1;pos>=0;pos--){
    const entry=entries[pos];
    if(entry?.sameDocument!==true||!entry.url)break;
    try{if(new URL(entry.url).origin!==origin)break;}catch{break;}
    steps++;
  }
  return steps;
}

export function localDestination(value?:string|null){
  if(!value)return null;
  try{
    const url=new URL(value,window.location.href);
    return url.origin===window.location.origin && /^https?:$/.test(url.protocol)?url:null;
  }catch{return null;}
}

export function hasLocalPreviousEntry(){
  const navigation=nativeNavigation();
  const index=navigation?.currentEntry?.index??-1;
  if(navigation) return index>0&&Boolean(localDestination(navigation.entries()[index-1]?.url));
  return readTrailDepth(window.history.state,activeDocument)>0;
}

export function installSiteHistory(){
  const history=window.history;
  const push=history.pushState;
  const replace=history.replaceState;
  const id=crypto.randomUUID();
  activeDocument=id;
  // Establish a known boundary. Never count an older document or a prior site.
  replace.call(history,{...history.state,[trailKey]:{document:id,depth:0}},'');
  const record:History['pushState']=function(data,title,url){
    const depth=readTrailDepth(history.state,id)+1;
    push.call(history,{...data,[trailKey]:{document:id,depth}},title,url);
  };
  const preserve:History['replaceState']=function(data,title,url){
    replace.call(history,{...data,[trailKey]:{document:id,depth:readTrailDepth(history.state,id)}},title,url);
  };
  history.pushState=record;
  history.replaceState=preserve;
  return ()=>{
    if(history.pushState===record)history.pushState=push;
    if(history.replaceState===preserve)history.replaceState=replace;
    if(activeDocument===id)activeDocument='';
  };
}

export function goHome(replace:(href:string)=>void){
  if(resetPending)return;
  const history=window.history;
  const navigation=nativeNavigation();
  const steps=navigation?sameDocumentSteps(navigation.entries(),navigation.currentEntry?.index??-1,window.location.origin):
    Math.min(readTrailDepth(history.state,activeDocument),Math.max(0,history.length-1));
  const atRoot=()=>window.location.pathname==='/'&&!window.location.search&&!window.location.hash;
  const replaceRoot=()=>{
    if(atRoot())window.scrollTo(0,0);
    else replace('/');
  };
  if(!steps){replaceRoot();return;}
  resetPending=true;
  const original=window.location.href;
  const finish=(fromPop:boolean)=>{
    window.removeEventListener('popstate',popped);
    window.clearTimeout(timer);
    resetPending=false;
    if(fromPop||window.location.href===original)replaceRoot();
  };
  const popped=()=>finish(true);
  const timer=window.setTimeout(()=>finish(false),700);
  window.addEventListener('popstate',popped,{once:true});
  try{history.go(-steps);}catch{finish(false);}
}
