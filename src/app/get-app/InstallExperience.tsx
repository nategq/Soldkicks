'use client';

import Link from 'next/link';
import AppShare from '@/components/AppShare';
import actionStyles from '@/components/KnicksAction.module.css';
import {useRef,useState,useSyncExternalStore} from 'react';
import {promptToInstall} from '@/lib/app-install';
import {dismissInstall,hasDismissedInstall,subscribeToInstallChoice} from '@/lib/app-install-choice';
import {appDevice} from '@/lib/app-sharing';
import {useAppInstallState} from '@/lib/use-app-install-state';

const noSubscription=()=>()=>{};
const serverDevice=()=> 'other' as const;
const currentDevice=()=>appDevice(navigator.userAgent,navigator.platform,navigator.maxTouchPoints);
const serverChoice=()=>false;

export default function InstallExperience({homepage=false}:{homepage?:boolean}){
  const state=useAppInstallState();
  const device=useSyncExternalStore(noSubscription,currentDevice,serverDevice);
  const dismissed=useSyncExternalStore(subscribeToInstallChoice,hasDismissedInstall,serverChoice);
  const [manual,setManual]=useState(false);
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const inFlight=useRef(false);
  const installed=state==='installed';
  const showInstall=homepage||!dismissed||manual;

  async function install(){
    if(inFlight.current)return;
    inFlight.current=true;
    setNotice('');
    try{
      const prompt=promptToInstall();
      if(!prompt){setManual(!manual);return;}
      setManual(false);
      setBusy(true);
      const result=await prompt;
      if(result.outcome==='dismissed'){dismissInstall();setNotice('You can keep browsing without installing.');}
      else setNotice('Install accepted. Look for SoldKicks on your Home Screen or in your app launcher.');
    }catch{
      setManual(true);
      setNotice('The browser couldn’t open the install prompt. Use the steps below.');
    }finally{inFlight.current=false;setBusy(false);}
  }

  return <div className="space-y-3">
    {!homepage&&installed&&<p className="text-sm">SoldKicks is ready to open. If you’re already in the app, keep browsing here.</p>}
    <div className="flex flex-wrap gap-2">
      {!installed&&showInstall&&<button type="button" className={actionStyles.signature} onClick={install} disabled={busy}
        {...(state!=='prompt'?{'aria-controls':'soldkicks-install-steps','aria-expanded':manual}:{})}>
        {homepage?'Install App':'Install SoldKicks App'}
      </button>}
      {/* A normal same-origin link gives browsers that support app link handling a chance to open the PWA. */}
      {homepage?<AppShare/>:<Link href="/" className={installed?actionStyles.signature:'button min-h-11'}
        onClick={installed?undefined:()=>{setManual(false);dismissInstall();}}>
        {installed?'Continue to SoldKicks':'Continue Without Installing'}
      </Link>}
    </div>
    {notice&&<p role="status" className="text-sm">{notice}</p>}
    {!installed&&!showInstall&&<button type="button" className="min-h-11 text-sm underline underline-offset-2" onClick={install}>Show installation options</button>}
    {!installed&&<div id="soldkicks-install-steps" hidden={!manual}>
      {(device==='apple-safari'||device==='apple-other')?<section className="panel space-y-3">
        <h2>Add to your iPhone or iPad</h2>
        {device==='apple-other'&&<p>If this link opened inside another app, open it in Safari first.</p>}
        <ol className="space-y-2 text-sm">
          <li className="flex gap-2"><span className="shrink-0 font-bold text-[#F58426]" aria-hidden="true">1.</span><span>In Safari, tap the browser’s <strong>Share <span aria-hidden="true">↑</span></strong> button, not the SoldKicks share button. If it isn’t visible, check Safari’s page menu.</span></li>
          <li className="flex gap-2"><span className="shrink-0 font-bold text-[#F58426]" aria-hidden="true">2.</span><span>Tap <strong>Add to Home Screen</strong>. Turn on <strong>Open as Web App</strong> if shown, then tap <strong>Add</strong>.</span></li>
        </ol>
        <p className="text-sm">Don’t see Add to Home Screen? Scroll down to <strong>Edit Actions</strong>.</p>
      </section>:device==='android'?<section className="panel space-y-2">
        <h2>Add to your Android Home Screen</h2>
        <p className="text-sm">Open this link in Chrome. From the <strong>⋮</strong> menu, tap <strong>Install app</strong> or <strong>Add to Home screen</strong> if available.</p>
      </section>:<section className="panel space-y-2">
        <h2>Install from your browser</h2>
        <p className="text-sm">Look for an install icon in the address bar or an install option in your browser menu.</p>
      </section>}
    </div>}
    {!homepage&&!installed&&<p className="text-sm">Already installed? If your browser didn’t open the app, tap the SoldKicks icon on your Home Screen or app launcher.</p>}
    {!homepage&&<details className="text-sm">
      <summary className="cursor-pointer underline underline-offset-2">Remove it anytime</summary>
      <p className="mt-2">Press and hold the SoldKicks Home Screen icon and choose Remove, Delete or Uninstall. This doesn’t delete your account.</p>
    </details>}
  </div>;
}
