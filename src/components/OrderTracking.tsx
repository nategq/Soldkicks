'use client';

import {useState} from 'react';
import {trackingUrl} from '@/lib/orders';

export default function OrderTracking({carrier, tracking}: {carrier: string; tracking: string}) {
  const [notice, setNotice] = useState('');
  const url = trackingUrl(carrier, tracking);
  async function copy() {
    try {
      await navigator.clipboard.writeText(tracking);
      setNotice('Tracking number copied.');
    } catch {
      setNotice('Select the tracking number to copy it.');
    }
  }
  return <div className="flex flex-wrap items-center gap-2">
    <span>{carrier}</span>
    {url ? <a href={url} className="break-all underline" target="_blank" rel="noopener noreferrer">{tracking}</a>
      : <span className="break-all">{tracking}</span>}
    <button type="button" onClick={copy}>Copy tracking</button>
    {notice && <span role="status">{notice}</span>}
  </div>;
}
