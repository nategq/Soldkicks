'use client';

import Link from 'next/link';
import {usePathname,useRouter} from 'next/navigation';
import {useEffect,useSyncExternalStore} from 'react';

type NavigationHistory=EventTarget & {
  currentEntry:{index:number}|null;
  entries:()=>{url?:string|null}[];
};

const backKey='soldKicksPreviousEntry';
const nativeNavigation=()=> (window as unknown as {navigation?:NavigationHistory}).navigation;
const historyEvent='soldkicks-history-change';

function subscribe(callback:()=>void){
  const navigation=nativeNavigation();
  const afterCommit=()=>queueMicrotask(callback);
  navigation?.addEventListener('currententrychange',afterCommit);
  window.addEventListener('popstate',callback);
  window.addEventListener(historyEvent,callback);
  return ()=>{
    navigation?.removeEventListener('currententrychange',afterCommit);
    window.removeEventListener('popstate',callback);
    window.removeEventListener(historyEvent,callback);
  };
}

function localDestination(value?:string|null){
  if(!value)return null;
  const url=new URL(value,window.location.href);
  return url.origin===window.location.origin && /^https?:$/.test(url.protocol) ? url : null;
}

function previousEntry(){
  const navigation=nativeNavigation();
  const index=navigation?.currentEntry?.index??-1;
  return navigation ? Boolean(localDestination(navigation.entries()[index-1]?.url)) : window.history.state?.[backKey]===true;
}

function referringPage(){
  const referrer=localDestination(document.referrer);
  return referrer && referrer.pathname!==window.location.pathname ? referrer : null;
}

function canGoBackFromHome(){
  return previousEntry()||Boolean(referringPage());
}

function fallbackFor(path:string){
  if(path.startsWith('/live/'))return '/live-rooms';
  if(path.startsWith('/releases/'))return '/releases';
  if(path.startsWith('/admin/'))return '/admin';
  if(path.startsWith('/profile/mail/'))return '/profile/mail';
  if(path.startsWith('/profile/')||path.startsWith('/orders/'))return '/profile';
  if(path.startsWith('/sell/'))return '/sell';
  if(path.startsWith('/sellers/'))return '/marketplace';
  if(path.startsWith('/members/'))return '/members';
  return '/';
}

export default function SiteBack(){
  const pathname=usePathname();
  const router=useRouter();
  const homeHasBack=useSyncExternalStore(subscribe,canGoBackFromHome,()=>false);
  // On older Safari, track same-document entries as Next creates them.
  // Preserve Next's own history state and leave external entries unmarked.
  useEffect(()=>{
    if(nativeNavigation())return;
    const history=window.history;
    const push=history.pushState;
    const replace=history.replaceState;
    const markPush:History['pushState']=function(data,title,url){
      push.call(history,{...data,[backKey]:true},title,url);
      queueMicrotask(()=>window.dispatchEvent(new Event(historyEvent)));
    };
    const keepMark:History['replaceState']=function(data,title,url){
      replace.call(history,history.state?.[backKey] ? {...data,[backKey]:true} : data,title,url);
    };
    history.pushState=markPush;
    history.replaceState=keepMark;
    return ()=>{
      if(history.pushState===markPush)history.pushState=push;
      if(history.replaceState===keepMark)history.replaceState=replace;
    };
  },[]);

  if(!pathname||(pathname==='/'&&!homeHasBack))return null;
  const fallback=fallbackFor(pathname);

  return <div className="site-back-bar border-b border-zinc-800 bg-zinc-950">
    <nav className="shell flex h-11 items-center" aria-label="Back navigation">
      <Link href={fallback} className="inline-flex min-h-11 items-center gap-1.5 pr-4 text-sm font-semibold hover:underline"
        onClick={event=>{
          if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return;
          if(previousEntry()){
            event.preventDefault();
            router.back();
          }else{
            const referrer=referringPage();
            if(referrer){
              event.preventDefault();
              router.push(referrer.pathname+referrer.search+referrer.hash);
            }
          }
        }}>
        <span aria-hidden="true">←</span> Back
      </Link>
    </nav>
  </div>;
}
