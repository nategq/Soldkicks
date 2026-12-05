// A local preference only: no account, analytics, cookie, or backend needed.
export const installChoiceKey='soldkicks:install-invite-dismissed';
const listeners=new Set<()=>void>();
let dismissedHere=false;

export function hasDismissedInstall(){
  if(dismissedHere)return true;
  try{return window.localStorage.getItem(installChoiceKey)==='yes';}
  catch{return false;}
}

export function dismissInstall(){
  dismissedHere=true;
  try{window.localStorage.setItem(installChoiceKey,'yes');}catch{/* Session-only in restrictive browsers. */}
  listeners.forEach(listener=>listener());
}

export function subscribeToInstallChoice(listener:()=>void){
  const onStorage=(event:StorageEvent)=>{if(event.key===installChoiceKey||event.key===null)listener();};
  listeners.add(listener);
  window.addEventListener('storage',onStorage);
  return ()=>{listeners.delete(listener);window.removeEventListener('storage',onStorage);};
}
