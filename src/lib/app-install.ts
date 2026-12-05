type BrowserInstallPrompt=Event & {prompt:()=>Promise<{outcome:'accepted'|'dismissed'}>};
let available:BrowserInstallPrompt|null=null;
let installedHere=false;
const mainManifest='/manifest.json';
const listeners=new Set<()=>void>();

function notify(){listeners.forEach(listener=>listener());}

export function isAppStandalone(){
  return window.matchMedia('(display-mode: standalone)').matches||
    (typeof navigator!=='undefined'&&(navigator as Navigator & {standalone?:boolean}).standalone===true);
}

export function getAppInstallState(){
  if(!isMainApp())return 'separate' as const;
  if(installedHere||isAppStandalone())return 'installed' as const;
  return available?'prompt' as const:'guide' as const;
}

export function subscribeToAppInstallState(listener:()=>void){
  const display=window.matchMedia('(display-mode: standalone)');
  listeners.add(listener);
  display.addEventListener?.('change',listener);
  return ()=>{listeners.delete(listener);display.removeEventListener?.('change',listener);};
}

function isMainApp(){
  const manifest=document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  return Boolean(manifest && new URL(manifest.href).pathname===mainManifest);
}

export function listenForInstallPrompt(){
  function onPrompt(event:Event){
    if(!isMainApp()||installedHere)return; // Leave the separate SoldKicks Mail installation alone.
    event.preventDefault(); // Never present a site-controlled prompt on page load.
    const candidate=event as BrowserInstallPrompt;
    if(typeof candidate.prompt==='function'){available=candidate;notify();}
  }
  function onInstalled(){if(!isMainApp())return;installedHere=true;available=null;notify();}
  window.addEventListener('beforeinstallprompt',onPrompt);
  window.addEventListener('appinstalled',onInstalled);
  return ()=>{
    window.removeEventListener('beforeinstallprompt',onPrompt);
    window.removeEventListener('appinstalled',onInstalled);
    available=null;
  };
}

export function promptToInstall(){
  if(!available||!isMainApp()||installedHere||isAppStandalone())return null;
  const event=available;
  available=null; // Chromium permits each event to be used only once.
  // Call synchronously while the tap's browser activation is still available.
  try{return event.prompt();}finally{notify();}
}
