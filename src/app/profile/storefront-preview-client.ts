'use client';

import {useCallback,useEffect,useRef,useState} from 'react';

type Request={action:'inbox'}|{action:'status'|'recover'|'offer_second';listingId:string};

export type PreviewSettlement={
  state:string;
  amountCents:number|null;
  recoveryUntil:string|null;
  canRecover:boolean;
  secondChance?:boolean;
  ordinal?:1|2;
};

export type PreviewSettlementStatus=PreviewSettlement&{
  isWinner:boolean;
  isSeller:boolean;
  canOfferSecondChance:boolean;
  canRelist?:boolean;
};

export type PreviewSettlementInbox={
  enabled:boolean;
  items:Array<PreviewSettlement&{listingId:string;title:string}>;
};

export async function storefrontSettlement<T>(request:Request,signal?:AbortSignal):Promise<T>{
  const response=await fetch('/api/storefront-settlement',{
    method:'POST',credentials:'same-origin',cache:'no-store',signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify(request),
  });
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data) throw new Error(typeof data?.error==='string'?data.error:'Preview payments are temporarily unavailable.');
  return data;
}

export function isSandboxStripeCheckout(value:string){
  try {
    const url=new URL(value);
    return url.origin==='https://checkout.stripe.com'&&!url.username&&!url.password&&/^\/c\/pay\/cs_test_[A-Za-z0-9_]+$/.test(url.pathname);
  }catch{return false;}
}

export const previewPaid=(state:string)=>state==='paid'||state==='succeeded';
export const previewSecondChance=(entry:PreviewSettlement)=>Boolean(entry.secondChance||entry.ordinal===2);

export function previewBuyerStatus(state:string){
  if(previewPaid(state)) return 'Test payment complete';
  if(['processing','pending','attempting','attempt_started'].includes(state)) return 'Test payment processing';
  if(state==='recovery_open') return 'Test payment needs your attention';
  if(['expired','recovery_expired','failed','cancelled','unavailable','not_available','forfeited','closed','unpaid'].includes(state)) return 'Test payment no longer available';
  return 'Checking test payment';
}

export function previewSellerStatus(state:string){
  if(previewPaid(state)) return 'Test payment complete';
  if(['processing','pending','attempting','attempt_started'].includes(state)) return 'Test payment processing';
  if(state==='recovery_open') return 'Waiting for the buyer to complete test payment';
  if(['expired','recovery_expired','failed','cancelled','unavailable','not_available','forfeited','closed','unpaid'].includes(state)) return 'Closed without a test payment';
  return 'Checking test payment';
}

// Only mounted, visible account panels poll. A replacement from an action
// invalidates an in-flight read so it cannot bring a stale button back.
export function usePreviewSettlement<T>(load:(signal:AbortSignal)=>Promise<T>,shouldPoll:(value:T)=>boolean,observe=false){
  const [value,setValue]=useState<T|null>(null);
  const [unavailable,setUnavailable]=useState(false);
  const revision=useRef(0);
  const current=useRef<T|null>(null);
  const target=useRef<HTMLDivElement|null>(null);
  const refreshRef=useRef<(()=>void)|null>(null);
  const replace=useCallback((next:T)=>{
    revision.current++;
    current.current=next;
    setValue(next);
    setUnavailable(false);
  },[]);
  const refresh=useCallback(()=>refreshRef.current?.(),[]);

  useEffect(()=>{
    let inView=!observe||typeof IntersectionObserver==='undefined';
    let disposed=false;
    let controller:AbortController|null=null;
    async function update(force=false){
      if(disposed||!inView||document.visibilityState!=='visible'||controller||(!force&&current.current&&!shouldPoll(current.current))) return;
      const request=new AbortController();
      const before=revision.current;
      controller=request;
      try{
        const result=await load(request.signal);
        if(!disposed&&!request.signal.aborted&&revision.current===before) replace(result);
      }catch{
        if(!disposed&&!request.signal.aborted&&revision.current===before) setUnavailable(true);
      }finally{
        if(controller===request) controller=null;
      }
    }
    const onVisibility=()=>{
      if(document.visibilityState!=='visible'){controller?.abort();controller=null;}
      else void update();
    };
    const observer=observe&&typeof IntersectionObserver!=='undefined'&&target.current
      ?new IntersectionObserver(([entry])=>{
        inView=Boolean(entry?.isIntersecting);
        if(inView) void update();
        else{controller?.abort();controller=null;}
      })
      :null;
    if(observer&&target.current) observer.observe(target.current);
    const forceRefresh=()=>void update(true);
    refreshRef.current=forceRefresh;
    const timer=window.setInterval(()=>void update(),20_000);
    document.addEventListener('visibilitychange',onVisibility);
    void update();
    return ()=>{
      disposed=true;
      controller?.abort();
      observer?.disconnect();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',onVisibility);
      if(refreshRef.current===forceRefresh) refreshRef.current=null;
    };
  },[load,shouldPoll,observe,replace]);

  return {value,unavailable,replace,refresh,target};
}
