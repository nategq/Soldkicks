'use client';

import {useState} from 'react';
import {dollars} from '@/lib/market';
import {useClock} from '@/components/ListingCard';
import {
  isSandboxStripeCheckout,previewBuyerStatus,previewPaid,previewSecondChance,storefrontSettlement,
  usePreviewSettlement,type PreviewSettlementInbox,
} from './storefront-preview-client';

const load=(signal:AbortSignal)=>storefrontSettlement<PreviewSettlementInbox>({action:'inbox'},signal);
const shouldPoll=(inbox:PreviewSettlementInbox)=>inbox.enabled!==false;

export default function StorefrontPreviewInbox(){
  const {value,unavailable,refresh}=usePreviewSettlement(load,shouldPoll);
  const now=useClock();
  const [busy,setBusy]=useState<string|null>(null);
  const [note,setNote]=useState<{id:string;message:string}|null>(null);

  async function complete(listingId:string){
    if(busy) return;
    setBusy(listingId);
    setNote(null);
    try{
      const result=await storefrontSettlement<{url:string}>({action:'recover',listingId});
      if(!result.url||!isSandboxStripeCheckout(result.url)) throw new Error('A Stripe test checkout could not be opened.');
      window.location.assign(result.url);
    }catch(error){
      setBusy(null);
      setNote({id:listingId,message:(error as Error).message});
      refresh();
    }
  }

  if(value?.enabled===false||(!value&&!unavailable)) return null;
  return <section aria-label="Storefront Preview payments" className="panel space-y-3">
    <h2>Storefront Preview payments</h2>
    <p className="muted text-sm">Stripe test payments only. Never use a real card. No real money moves.</p>
    {unavailable&&<p className="text-sm" role="status">Could not refresh Preview payments. <button type="button" onClick={refresh}>Try again</button></p>}
    {value?.items.length===0&&<p className="muted text-sm">No Storefront Preview payments yet.</p>}
    {!!value?.items.length&&<ul className="divide-y divide-zinc-800">
      {value.items.map(item=>{
        const expires=item.recoveryUntil?Date.parse(item.recoveryUntil):Number.NaN;
        const windowEnded=now!==null&&Number.isFinite(expires)&&expires<=now;
        const canRecover=!unavailable&&item.canRecover&&now!==null&&Number.isFinite(expires)&&!windowEnded;
        const status=windowEnded&&(item.canRecover||item.state==='recovery_open')?'Payment window expired':previewBuyerStatus(item.state);
        return <li key={item.listingId} className="flex flex-wrap items-start justify-between gap-2 py-3">
          <div className="min-w-0 flex-1 basis-52 space-y-1">
            <p className="wrap-break-word font-semibold">{item.title}{item.amountCents!=null&&' · '+dollars(item.amountCents)}</p>
            {previewSecondChance(item)&&<p className="text-sm font-semibold text-sky-300">Second-chance offer</p>}
            <p className="text-sm">{status}</p>
            {item.recoveryUntil&&Number.isFinite(expires)&&!previewPaid(item.state)&&
              <p className="muted text-sm">{windowEnded?'Payment window ended':'24-hour payment window ends'} <time dateTime={item.recoveryUntil}>{new Date(expires).toLocaleString()}</time>.</p>}
            {note?.id===item.listingId&&<p role="status" className="text-sm">{note.message}</p>}
          </div>
          {canRecover&&<button type="button" className="primary min-h-11" disabled={busy!==null} onClick={()=>void complete(item.listingId)}>{busy===item.listingId?'Opening test checkout…':'Complete Payment (test)'}</button>}
        </li>;
      })}
    </ul>}
  </section>;
}
