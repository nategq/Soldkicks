'use client';

import {useEffect, useState} from 'react';
import {usePathname} from 'next/navigation';

export default function Install() {
  const pathname = usePathname();
  const [status, setStatus] = useState('');
  const [link, setLink] = useState('');
  const [showInstallTip, setShowInstallTip] = useState(false);

  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js').catch(console.error);
    }
    const iphone = /iPhone/i.test(navigator.userAgent);
    setShowInstallTip(iphone && !window.matchMedia('(display-mode: standalone)').matches);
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
    {showInstallTip && <details className="mt-3"><summary>Add to iPhone Home Screen</summary>
      <p>Open Sold Kicks in Safari. Tap Share, then Add to Home Screen.</p>
    </details>}
  </footer>;
}
