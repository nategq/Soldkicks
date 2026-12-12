'use client';

import {useEffect,useRef,type MouseEvent,type ReactNode} from 'react';

const version='sk-home-exposure-v1';
const visitorKey=version+'-visitor';
const arrivalKey=version+'-arrival';
const visibleFraction=0.5;
const dwellMilliseconds=1000;
const arrivalTtl=10*60*1000;
type ExposureKind='impression'|'listing_click'|'storefront_visit';
type Arrival={token:string;path:string;expires:number};

function permitted(){
 return navigator.doNotTrack!=='1'&&navigator.doNotTrack!=='yes'&&
  !(navigator as Navigator&{globalPrivacyControl?:boolean}).globalPrivacyControl&&
  !navigator.webdriver;
}
function browserDayId(){
 const day=new Date().toISOString().slice(0,10),prior=localStorage.getItem(visitorKey);
 if(prior?.startsWith(day+':'))return prior.slice(11);
 const id=crypto.randomUUID();
 localStorage.setItem(visitorKey,day+':'+id);
 return id;
}
function send(kind:ExposureKind,token:string){
 if(!permitted())return;
 try{
  void fetch('/api/analytics/home-seller',{method:'POST',credentials:'omit',keepalive:true,
   headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,token,visitor:browserDayId()})}).catch(()=>{});
 }catch{/* No persistence available: do not track. */}
}

export default function HomeSellerExposure({token,children}:{token?:string|null;children:ReactNode}){
 const card=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(!token||!card.current||!permitted()||typeof IntersectionObserver==='undefined')return;
  const target=card.current;
  let shown=false,inView=false,timer:ReturnType<typeof setTimeout>|undefined;
  const clear=()=>{clearTimeout(timer);timer=undefined;};
  const maybe=()=>{
   clear();
   if(!shown&&inView&&document.visibilityState==='visible')timer=setTimeout(()=>{
    if(!inView||document.visibilityState!=='visible')return;
    shown=true;send('impression',token);observer.disconnect();
   },dwellMilliseconds);
  };
  const observer=new IntersectionObserver(([entry])=>{
   inView=Boolean(entry?.isIntersecting&&entry.intersectionRatio>=visibleFraction);
   maybe();
  },{threshold:visibleFraction});
  observer.observe(target);
  document.addEventListener('visibilitychange',maybe);
  return ()=>{clear();observer.disconnect();document.removeEventListener('visibilitychange',maybe);};
 },[token]);
 function onClick(event:MouseEvent<HTMLDivElement>){
  if(!token||!permitted()||!event.isTrusted||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||
   !(event.target instanceof Element))return;
  const link=event.target.closest<HTMLAnchorElement>('a[data-exposure]');
  if(!link||!event.currentTarget.contains(link)||link.target&&link.target!=='_self')return;
  const url=new URL(link.href,location.href);
  if(url.origin!==location.origin)return;
  if(link.dataset.exposure==='listing')send('listing_click',token);
  if(link.dataset.exposure==='storefront'&&!url.search){
   try{sessionStorage.setItem(arrivalKey,JSON.stringify({token,path:decodeURIComponent(url.pathname),expires:Date.now()+arrivalTtl} satisfies Arrival));}
   catch{/* Cross-page attribution is optional. */}
  }
 }
 return <div ref={card} className="h-full min-w-0" onClickCapture={onClick}>{children}</div>;
}

export function HomeSellerStorefrontArrival({path}:{path:string}){
 useEffect(()=>{
  if(!permitted())return;
  const arrive=()=>{
   if(document.visibilityState!=='visible')return;
   try{
    const pending=JSON.parse(sessionStorage.getItem(arrivalKey)??'null') as Arrival|null;
    if(!pending)return;
    if(pending.expires<=Date.now()){sessionStorage.removeItem(arrivalKey);return;}
    if(pending.path!==decodeURIComponent(path)||pending.path!==decodeURIComponent(location.pathname))return;
    sessionStorage.removeItem(arrivalKey);
    send('storefront_visit',pending.token);
   }catch{/* Malformed storage is not counted. */}
  };
  arrive();
  document.addEventListener('visibilitychange',arrive);
  return ()=>document.removeEventListener('visibilitychange',arrive);
 },[path]);
 return null;
}
