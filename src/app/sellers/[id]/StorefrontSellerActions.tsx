'use client';

import {useState} from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {send} from '@/lib/market';

const ListingForm=dynamic(()=>import('@/app/sell/post/form'));

export default function StorefrontSellerActions({sellerId,verified,live}:{sellerId:string;verified:boolean;live:boolean}){
  const [posting,setPosting]=useState(false);
  const router=useRouter();
  if(!verified) return <Link href="/profile" className="underline">Complete seller verification to post or go live</Link>;
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2">
      <button type="button" className="primary" aria-expanded={posting} onClick={()=>setPosting(value=>!value)}>
        {posting?'Close posting form':'Post sneakers'}
      </button>
      <Link href="/sell/studio" className="button">{live?'Return to studio':'Go live'}</Link>
      <Link href="/sell" className="self-center underline">Seller dashboard</Link>
    </div>
    {posting&&<ListingForm sellerId={sellerId} onMarketplacePosted={id=>{
      setPosting(false);
      router.replace('/sellers/'+sellerId+'?listing='+encodeURIComponent(id));
    }}/>}
  </div>;
}

export function RemoveStorefrontListing({id,name,returnTo}:{id:string;name:string;returnTo?:string}){
  const router=useRouter();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function remove(){
    if(!window.confirm('Remove '+name+' from sale?')) return;
    setBusy(true);
    setError('');
    try{
      await send('listings',{id},'DELETE');
      if(returnTo) router.replace(returnTo);
      else router.refresh();
    }catch(reason){
      setError(reason instanceof Error?reason.message:'Could not remove this listing.');
      setBusy(false);
    }
  }
  return <div className="mt-2 space-y-1">
    <button type="button" disabled={busy} aria-label={'Remove '+name} onClick={remove}>{busy?'Removing…':'Remove'}</button>
    {error&&<p role="alert" className="text-sm">{error}</p>}
  </div>;
}
