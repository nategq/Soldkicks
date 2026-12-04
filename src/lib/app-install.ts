type BrowserInstallPrompt=Event & {prompt:()=>Promise<{outcome:'accepted'|'dismissed'}>};
let available:BrowserInstallPrompt|null=null;
const mainManifest='/manifest.json';

function isMainApp(){
  const manifest=document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  return Boolean(manifest && new URL(manifest.href).pathname===mainManifest);
}

export function listenForInstallPrompt(){
  function onPrompt(event:Event){
    if(!isMainApp())return; // Leave the separate SoldKicks Mail installation alone.
    event.preventDefault(); // Never present a site-controlled prompt on page load.
    const candidate=event as BrowserInstallPrompt;
    if(typeof candidate.prompt==='function')available=candidate;
  }
  function onInstalled(){available=null;}
  window.addEventListener('beforeinstallprompt',onPrompt);
  window.addEventListener('appinstalled',onInstalled);
  return ()=>{
    window.removeEventListener('beforeinstallprompt',onPrompt);
    window.removeEventListener('appinstalled',onInstalled);
    available=null;
  };
}

export function promptToInstall(){
  if(!available||!isMainApp()||window.matchMedia('(display-mode: standalone)').matches)return null;
  const event=available;
  available=null; // Chromium permits each event to be used only once.
  // Call synchronously while the tap's browser activation is still available.
  return event.prompt();
}
