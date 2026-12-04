'use client';

import {useEffect, useState} from 'react';
import {usePathname} from 'next/navigation';
import {listenForInstallPrompt} from '@/lib/app-install';

export default function Install() {
  const pathname = usePathname();
  const [status, setStatus] = useState('');
  const [link, setLink] = useState('');

  useEffect(() => {
    const stopListening=listenForInstallPrompt();
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js').catch(console.error);
    }
    return stopListening;
  }, []);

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

  if (pathname !== '/') return null;

  return <footer className="shell pb-8">
    <button type="button" onClick={share}>Share Sold Kicks</button>
    <p role="status">{status}</p>
    {link && <input aria-label="Sold Kicks link" readOnly value={link} onFocus={event => event.currentTarget.select()} />}
  </footer>;
}
