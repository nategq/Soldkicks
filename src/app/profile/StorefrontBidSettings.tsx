'use client';

import {useEffect,useId,useRef,useState} from 'react';
import ListingBidInquiries from '@/components/ListingBidInquiries';
import {send} from '@/lib/market';

export type EndStorefrontBidResult={
  endsAt:string;
  hadBids:boolean;
  alreadyClosed:boolean;
  settlement:'no_bids'|'sandbox_queued'|'preview_only';
};

export default function StorefrontBidSettings({listingId,initialMessagesEnabled,canEnd,onEnded}:{
  listingId:string;
  initialMessagesEnabled:boolean;
  canEnd:boolean;
  onEnded:(result:EndStorefrontBidResult)=>void;
}){
  const id=useId();
  const trigger=useRef<HTMLButtonElement>(null);
  const end=useRef<HTMLButtonElement>(null);
  const cancel=useRef<HTMLButtonElement>(null);
  const inFlight=useRef(false);
  const [open,setOpen]=useState(false);
  const [confirmEnd,setConfirmEnd]=useState(false);
  const [messages,setMessages]=useState<boolean|null>(null);
  const [busy,setBusy]=useState<'messages'|'end'|null>(null);
  const [notice,setNotice]=useState('');
  const enabled=messages??initialMessagesEnabled;

  useEffect(()=>{
    if(confirmEnd) cancel.current?.focus({preventScroll:true});
  },[confirmEnd]);

  function close(){
    if(inFlight.current) return;
    setOpen(false);
    setConfirmEnd(false);
    setNotice('');
    trigger.current?.focus({preventScroll:true});
  }

  function cancelEnd(){
    if(inFlight.current) return;
    setConfirmEnd(false);
    setNotice('');
    requestAnimationFrame(()=>end.current?.focus({preventScroll:true}));
  }

  async function toggleMessages(){
    if(inFlight.current||confirmEnd) return;
    const next=!enabled;
    inFlight.current=true;
    setBusy('messages');
    setNotice('');
    try {
      const result=await send('listings/bid-settings',{action:'messages',listingId,enabled:next}) as {enabled:boolean};
      if(typeof result.enabled!=='boolean') throw new Error('Could not verify the Bid Messages setting. Refresh before trying again.');
      setMessages(result.enabled);
      setNotice(result.enabled?'Bid Messages are on.':'Bid Messages are off.');
    }catch(error){setNotice(message(error,'Could not update Bid Messages.'));}
    finally{inFlight.current=false;setBusy(null);}
  }

  async function endBid(){
    if(!canEnd||!confirmEnd||inFlight.current) return;
    inFlight.current=true;
    setBusy('end');
    setNotice('');
    try {
      const result=await send('listings/bid-settings',{action:'end_now',listingId}) as EndStorefrontBidResult;
      onEnded(result);
    }catch(error){setNotice(message(error,'Could not end this bid.'));}
    finally{inFlight.current=false;setBusy(null);}
  }

  return <div className="min-w-0 space-y-2" onKeyDown={event=>{
    if(event.key!=='Escape'||!open||inFlight.current) return;
    event.preventDefault();
    event.stopPropagation();
    if(confirmEnd) cancelEnd();
    else close();
  }}>
    <button type="button" ref={trigger} className="min-h-11" aria-expanded={open} aria-controls={id}
      disabled={busy!==null} onClick={()=>open?close():setOpen(true)}>Bid Settings / Edit Tools</button>
    <div id={id} hidden={!open}>
      {open&&<section aria-label="Bid settings" className="min-w-0 space-y-3 rounded-xl border border-[#006BB6]/60 bg-zinc-950 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">Bid settings</p>
          <button type="button" className="min-h-11" disabled={busy!==null} onClick={close}>Close settings</button>
        </div>
        <div className="space-y-1">
          <button type="button" role="switch" aria-label="Bid Messages" aria-checked={enabled} aria-describedby={id+'-messages'}
            disabled={busy!==null||confirmEnd} className="min-h-11" onClick={()=>void toggleMessages()}>
            {busy==='messages'?'Saving…':enabled?'Bid Messages: On':'Bid Messages: Off'}
          </button>
          <p id={id+'-messages'} className="muted text-sm">Allow signed-in shoppers to ask you private questions about this listing. Off by default.</p>
        </div>
        <ListingBidInquiries listingId={listingId} mode="seller"/>
        {canEnd&&<>
          <button type="button" ref={end} className="min-h-11 border-[#F58426]/60" aria-expanded={confirmEnd} aria-controls={id+'-confirm'}
            disabled={busy!==null||confirmEnd} onClick={()=>{setNotice('');setConfirmEnd(true);}}>End Bid Now</button>
          <div id={id+'-confirm'} hidden={!confirmEnd}>
            {confirmEnd&&<section aria-labelledby={id+'-end-heading'} className="space-y-2 rounded-lg border border-[#F58426]/60 p-3">
              <h3 id={id+'-end-heading'} className="text-base font-semibold">End this bid now?</h3>
              <p className="text-sm">If there are no bids, this just closes the listing. If there’s a winner who consented to test payment, their highest bid goes to Stripe Sandbox. No real cards are charged. This can’t be undone.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" ref={cancel} className="min-h-11" disabled={busy!==null} onClick={cancelEnd}>Keep bidding open</button>
                <button type="button" className="primary min-h-11" disabled={busy!==null} onClick={()=>void endBid()}>
                  {busy==='end'?'Ending bid…':'Confirm End Bid Now'}
                </button>
              </div>
            </section>}
          </div>
        </>}
        <p role="status" className="text-sm">{notice}</p>
      </section>}
    </div>
  </div>;
}

function message(error:unknown,fallback:string){
  return error instanceof Error&&!(error instanceof SyntaxError)&&error.message?error.message:fallback;
}
