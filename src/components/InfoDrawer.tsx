'use client';

import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {infoPanels,isInfoPath,type InfoPath} from '@/lib/info-panels';
import {promptToInstall} from '@/lib/app-install';
import styles from './InfoDrawer.module.css';

type Panel={path:InfoPath;hash:string};
const fallbackCloseMs=350;

function lockPage(){
  const {scrollX,scrollY}=window;
  const body=document.body;
  const properties=['position','top','left','right'] as const;
  const previous=properties.map(key=>body.style[key]);
  const gutter=window.innerWidth-document.documentElement.clientWidth;
  Object.assign(body.style,{position:'fixed',top:`-${scrollY}px`,left:`-${scrollX}px`,right:`${gutter}px`});
  return ()=>{
    properties.forEach((key,index)=>{body.style[key]=previous[index];});
    window.scrollTo({left:scrollX,top:scrollY,behavior:'instant'});
  };
}

export default function InfoDrawer({panels}:{panels:Record<InfoPath,ReactNode>}){
  const dialog=useRef<HTMLDialogElement>(null);
  const content=useRef<HTMLDivElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const opener=useRef<HTMLElement|null>(null);
  const restore=useRef<(()=>void)|null>(null);
  const timeout=useRef<number|null>(null);
  const closing=useRef(false);
  const [panel,setPanel]=useState<Panel|null>(null);

  useLayoutEffect(()=>{
    if(!panel||!dialog.current||!content.current)return;
    const el=dialog.current;
    const scroller=content.current;
    if(!el.open){
      restore.current=lockPage();
      el.showModal();
    }
    heading.current?.focus({preventScroll:true});
    let anchor:HTMLElement|undefined;
    if(panel.hash){
      let id=panel.hash.slice(1);
      try{id=decodeURIComponent(id);}catch{/* Ignore malformed fragments. */}
      anchor=Array.from(scroller.querySelectorAll<HTMLElement>('[data-info-anchor]')).find(node=>node.dataset.infoAnchor===id);
    }
    if(anchor instanceof HTMLDetailsElement)anchor.open=true;
    scroller.scrollTop=anchor ? anchor.getBoundingClientRect().top-scroller.getBoundingClientRect().top+scroller.scrollTop-12 : 0;
  },[panel]);

  function finish(returnFocus=true){
    const el=dialog.current;
    if(!el?.open)return;
    if(timeout.current!==null)window.clearTimeout(timeout.current);
    timeout.current=null;
    el.close();
    delete el.dataset.closing;
    restore.current?.();
    restore.current=null;
    if(returnFocus)opener.current?.focus({preventScroll:true});
    opener.current=null;
    closing.current=false;
    setPanel(null);
  }

  function dismiss(){
    const el=dialog.current;
    if(!el?.open||closing.current)return;
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){finish();return;}
    closing.current=true;
    el.dataset.closing='true';
    timeout.current=window.setTimeout(()=>finish(),fallbackCloseMs);
  }

  useEffect(()=>{
    function handleClick(event:MouseEvent){
      if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return;
      const link=event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if(!link||(link.target&&link.target!=='_self')||link.hasAttribute('download'))return;
      const url=new URL(link.href,window.location.href);
      if(url.origin!==window.location.origin)return;
      const path=url.pathname.replace(/\/$/,'');
      if(!isInfoPath(path)||url.search||typeof dialog.current?.showModal!=='function'){
        // Allow normal navigation to checkout, live rooms, or other full pages.
        if(dialog.current?.contains(link))finish(false);
        return;
      }
      event.preventDefault();
      if(closing.current)return;
      const selected:Panel={path,hash:url.hash};
      function openGuide(){
        if(!dialog.current?.open)opener.current=link;
        setPanel(selected);
      }
      if(path==='/get-app'&&link.hasAttribute('data-install-app')){
        try{
          const prompt=promptToInstall();
          if(prompt){
            const from=window.location.href;
            void prompt.catch(()=>{
              if(link.isConnected&&window.location.href===from&&!closing.current)openGuide();
            });
            return;
          }
        }catch{/* Browsers can decline a prompt without presenting it. */}
      }
      openGuide();
    }

    function onBack(){finish(false);}
    document.addEventListener('click',handleClick,true);
    window.addEventListener('popstate',onBack);
    return ()=>{
      document.removeEventListener('click',handleClick,true);
      window.removeEventListener('popstate',onBack);
      if(timeout.current!==null)window.clearTimeout(timeout.current);
      restore.current?.();
    };
  },[]);

  return <dialog className={styles.dialog} ref={dialog} id="site-info-drawer" aria-labelledby="site-info-title"
    onCancel={event=>{event.preventDefault();dismiss();}}
    onClick={event=>{if(event.target===event.currentTarget)dismiss();}}
    onAnimationEnd={event=>{if(event.currentTarget===event.target&&closing.current)finish();}}>
    <div className={styles.frame}>
      <div className={styles.bar}>
        <h2 id="site-info-title" ref={heading} tabIndex={-1}>{panel ? infoPanels[panel.path] : ''}</h2>
        <div className={styles.actions}>
          <button type="button" onClick={dismiss}><span aria-hidden="true">▲</span> Collapse</button>
          <button type="button" onClick={dismiss}><span aria-hidden="true">×</span> Close</button>
        </div>
      </div>
      <div ref={content} className={styles.content}>{panel && <div key={panel.path}>{panels[panel.path]}</div>}</div>
    </div>
  </dialog>;
}
