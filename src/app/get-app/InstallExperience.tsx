'use client';

import {useState,useSyncExternalStore} from 'react';
import {promptToInstall} from '@/lib/app-install';
import {appDevice} from '@/lib/app-sharing';
import {useAppInstallState} from '@/lib/use-app-install-state';

const noSubscription=()=>()=>{};
const serverDevice=()=> 'other' as const;
const currentDevice=()=>appDevice(navigator.userAgent,navigator.platform,navigator.maxTouchPoints);

export default function InstallExperience(){
  const state=useAppInstallState();
  const device=useSyncExternalStore(noSubscription,currentDevice,serverDevice);
  const [notice,setNotice]=useState('');

  async function install(){
    try{
      const prompt=promptToInstall();
      if(!prompt){setNotice('Use the instructions below to install from your browser menu.');return;}
      await prompt;
    }catch{setNotice('The browser couldn’t open the prompt. Use the instructions below instead.');}
  }

  if(state==='installed')return <p className="panel text-sm">You’re already using the SoldKicks app. Share it with a friend below.</p>;

  return <div className="space-y-3">
    {state==='prompt'&&<button type="button" className="button primary min-h-11" onClick={install}>Install SoldKicks App</button>}
    {notice&&<p role="status" className="text-sm">{notice}</p>}
    {(device==='apple-safari'||device==='apple-other')?<section className="panel space-y-3">
      <h2>Add to your iPhone or iPad</h2>
      {device==='apple-other'&&<p>Open this link in Safari first.</p>}
      <ol className="space-y-2 text-sm">
        <li className="flex gap-2"><span className="shrink-0 font-bold text-[#F58426]" aria-hidden="true">1.</span><span>Tap <strong>Share <span aria-hidden="true">↑</span></strong> in Safari. If you don’t see it, open Safari’s page menu first.</span></li>
        <li className="flex gap-2"><span className="shrink-0 font-bold text-[#F58426]" aria-hidden="true">2.</span><span>Tap <strong>Add to Home Screen</strong>. Turn on <strong>Open as Web App</strong> if shown, then tap <strong>Add</strong>.</span></li>
      </ol>
      <p className="text-sm">Don’t see Add to Home Screen? Scroll down to <strong>Edit Actions</strong>.</p>
    </section>:device==='android'?<section className="panel space-y-2">
      <h2>Add to your Android Home Screen</h2>
      <p className="text-sm">If the install button isn’t shown, open this page in Chrome. From the <strong>⋮</strong> menu, tap <strong>Install app</strong> or <strong>Add to Home screen</strong> if available.</p>
    </section>:<section className="panel space-y-2">
      <h2>Install from your browser</h2>
      <p className="text-sm">Look for an install icon in the address bar or an install option in your browser menu. On a phone, open this page in Safari or Chrome for device-specific instructions.</p>
    </section>}
    <p className="text-sm">Already installed? If this link opened in your browser, tap the SoldKicks icon on your Home Screen to open the app.</p>
    <details className="text-sm">
      <summary className="cursor-pointer underline underline-offset-2">Remove it anytime</summary>
      <p className="mt-2">Press and hold the SoldKicks Home Screen icon and choose Remove, Delete or Uninstall. This doesn’t delete your account.</p>
    </details>
  </div>;
}
