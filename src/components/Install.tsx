'use client';

import {useEffect} from 'react';
import {usePathname} from 'next/navigation';
import {listenForInstallPrompt} from '@/lib/app-install';
import {useAppInstallState} from '@/lib/use-app-install-state';
import AppShare from './AppShare';
import './app-install-display.css';

export default function Install() {
  const pathname = usePathname();
  const installState=useAppInstallState();

  useEffect(() => {
    const stopListening=listenForInstallPrompt();
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js').catch(console.error);
    }
    return stopListening;
  }, []);

  useEffect(()=>{
    if(installState!=='installed')return;
    document.documentElement.setAttribute('data-soldkicks-installed','');
    return ()=>document.documentElement.removeAttribute('data-soldkicks-installed');
  },[installState]);

  // The install landing page already has the same share control in its invitation.
  if(pathname==='/get-app'||(pathname!=='/'&&installState!=='installed'))return null;

  return <div data-footer-app-share className="min-w-0" role="group" aria-label="Share SoldKicks">
    <AppShare signature/>
  </div>;
}
