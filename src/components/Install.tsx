'use client';

import {useEffect, useState} from 'react';
import {usePathname} from 'next/navigation';
import {listenForInstallPrompt} from '@/lib/app-install';
import {useAppInstallState} from '@/lib/use-app-install-state';
import AppShare from './AppShare';
import './app-install-display.css';

export default function Install() {
  const pathname = usePathname();
  const installState=useAppInstallState();
  const home=pathname==='/';
  const [status, setStatus] = useState('');
  const [link, setLink] = useState('');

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

  async function share() {
    const url = window.location.origin + '/';
    setStatus('');
    setLink('');
    try {
      if (navigator.share) {
        await navigator.share({title: 'Sold Kicks', url});
        return;
      }
      await navigator.clipboard.writeText(url);
      setStatus('Link copied.');
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      setLink(url);
      setStatus('Copy this link to share Sold Kicks.');
    }
  }

  if(!home&&installState!=='installed')return null;

  return <footer className="shell flex flex-wrap items-start gap-3 pb-8" aria-label="Share SoldKicks">
    <AppShare/>
    {home&&<div className="space-y-2"><button type="button" onClick={share} className="button min-h-11 text-sm">Share Sold Kicks</button>
    <p role="status" className={status?'text-sm':'sr-only'}>{status}</p>
    {link && <input aria-label="Sold Kicks link" readOnly value={link} onFocus={event => event.currentTarget.select()} />}</div>}
  </footer>;
}
