'use client';

import {useCallback,useState} from 'react';
import {dollars} from '@/lib/market';
import {sellerPaymentFeedback} from '@/lib/timed-auction-policy';
import {
  previewPaid,previewSecondChance,previewSellerStatus,storefrontSettlement,usePreviewSettlement,type PreviewSettlementStatus,
} from './storefront-preview-client';

const shouldPoll=(status:PreviewSettlementStatus)=>status.isSeller&&status.state!=='unavailable'&&!previewPaid(status.state);

export default function StorefrontSellerSettlement({listingId,highestBid,relisted,relisting,onRelist}:{
  listingId:string;
  highestBid:number;
  relisted:boolean;
  relisting:boolean;
  onRelist:()=>void;
}){
  const load=useCallback((signal:AbortSignal)=>storefrontSettlement<PreviewSettlementStatus>({action:'status',listingId},signal),[listingId]);
  const {value,unavailable,replace,refresh,target}=usePreviewSettlement(load,shouldPoll,true);
  const [sending,setSending]=useState(false);
  const [note,setNote]=useState('');

  async function offer(){
    if(sending||!value?.isSeller||!value.canOfferSecondChance||unavailable) return;
    if(!window.confirm('Offer the runner-up a 24-hour window to complete a Stripe test payment? No real payment will be collected.')) return;
    setSending(true);
    setNote('');
    try{
      const next=await storefrontSettlement<PreviewSettlementStatus>({action:'offer_second',listingId});
      replace({...next,canOfferSecondChance:false});
      setNote('Second-chance offer sent.');
    }catch(error){
      setNote((error as Error).message);
      refresh();
    }finally{setSending(false);}
  }

  const state=value?.isSeller?value:null;
  const canOffer=Boolean(!unavailable&&!relisted&&state?.canOfferSecondChance);
  const canRelist=Boolean(!unavailable&&!relisted&&state?.canRelist);
  return <div ref={target} className="min-w-0 space-y-2 border-l border-[#006BB6]/60 pl-3 text-sm">
    <p>{state&&state.state!=='unavailable'?previewSellerStatus(state.state):'Closed Preview bid'} · {dollars(state?.amountCents??highestBid)}</p>
    {state&&state.state!=='unavailable'&&
      <p role="status">{sellerPaymentFeedback({settlementState:state.state}).label}</p>}
    {state&&previewSecondChance(state)&&<p className="font-semibold text-sky-300">Second-chance offer</p>}
    {state?.recoveryUntil&&!previewPaid(state.state)&&
      <p className="muted">Payment deadline: <time dateTime={state.recoveryUntil}>{new Date(state.recoveryUntil).toLocaleString()}</time></p>}
    {unavailable&&<p role="status">Could not check test payment status. <button type="button" onClick={refresh}>Try again</button></p>}
    {(canOffer||canRelist||relisted)&&<div className="flex flex-wrap items-center gap-2">
      {canOffer&&<button type="button" className="min-h-11" disabled={sending||relisting} onClick={()=>void offer()}>{sending?'Sending test offer…':'Offer to runner-up'}</button>}
      {canRelist&&<button type="button" disabled={relisting||sending} onClick={onRelist}>Restart auction / Relist item</button>}
      {relisted&&<span className="muted">Relisted</span>}
    </div>}
    {note&&<p role="status">{note}</p>}
  </div>;
}
