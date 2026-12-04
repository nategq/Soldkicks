'use client';

import {createContext,useContext,useEffect,useId,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {dollars,send} from '@/lib/market';

export const AdminModerationEnabled=createContext(false);
export const AdminModerationProvider=AdminModerationEnabled.Provider;

const reasons=[
  ['non_sneaker','Non-sneaker'],
  ['prohibited','Prohibited item'],
  ['misleading','Misleading listing'],
  ['counterfeit','Suspected counterfeit'],
  ['other','Other rules violation'],
] as const;
type Mode='edit'|'end'|'remove';
type ListingState={ok:true;listingId:string;brand:string;modelName:string;description:string|null;priceCents:number;
  editScope:'fixed'|'description'|null;canEnd:boolean;revision:string};
type ModerationProps={listingId:string;compact?:boolean;onRemoved?:()=>void;showEnd?:boolean};

export default function AdminRemoveListing({listingId,compact=false,onRemoved,showEnd=true}:ModerationProps){
  const enabled=useContext(AdminModerationEnabled);
  return enabled?<ListingControl listingId={listingId} compact={compact} onRemoved={onRemoved} showEnd={showEnd}/>:null;
}

export function AdminModeratableCard({listingId,children,showEnd=true}:{
  listingId:string;children:ReactNode;showEnd?:boolean;
}){
  const enabled=useContext(AdminModerationEnabled);
  const [hidden,setHidden]=useState(false);
  if(!enabled)return children;
  if(hidden)return <p role="status" className="text-xs text-orange-300">Listing is no longer public. Order and bid history kept.</p>;
  return <div className="min-w-0 space-y-1">{children}
    <ListingControl listingId={listingId} compact showEnd={showEnd} onRemoved={()=>setHidden(true)}/>
  </div>;
}

function ListingControl({listingId,compact,onRemoved,showEnd}:Required<Pick<ModerationProps,'listingId'|'compact'|'showEnd'>>&Pick<ModerationProps,'onRemoved'>){
  const router=useRouter();
  const opener=useRef<HTMLButtonElement|null>(null);
  const [mode,setMode]=useState<Mode|null>(null);
  const [note,setNote]=useState('');
  const [hidden,setHidden]=useState(false);

  function close(){
    setMode(null);
    requestAnimationFrame(()=>opener.current?.focus({preventScroll:true}));
  }

  function finished(message:string,remove:boolean){
    setNote(message);
    if(remove){setHidden(true);onRemoved?.();}
    close();
    router.refresh();
  }

  if(hidden)return <p role="status" className="text-xs text-orange-300">{note}</p>;
  return <div aria-label="Admin listing moderation" className={'pointer-events-auto min-w-0 space-y-1 rounded-lg border border-orange-700/60 bg-zinc-950 '+(compact?'p-1.5':'p-2')}>
    <div className="flex min-w-0 flex-wrap gap-1.5">
      {([['edit','Edit'],...(showEnd?[['end','End Bid']]:[]),['remove','Remove Listing']] as [Mode,string][]).map(([key,label])=>
        <button key={key} type="button" aria-haspopup="dialog" className={'min-h-11 max-w-full border-orange-700 text-orange-200 '+(compact?'!px-1.5 !text-xs':'')}
          onClick={event=>{opener.current=event.currentTarget;setNote('');setMode(key);}}>{label}</button>)}
    </div>
    {note&&<p role="status" className="wrap-break-word text-xs">{note}</p>}
    {mode&&<ListingDialog key={mode} mode={mode} listingId={listingId} onClose={close} onFinished={finished}/>}
  </div>;
}

function ListingDialog({mode,listingId,onClose,onFinished}:{
  mode:Mode;listingId:string;onClose:()=>void;onFinished:(message:string,remove:boolean)=>void;
}){
  const id=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const locked=useRef(false);
  const [state,setState]=useState<ListingState|null>(null);
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [reason,setReason]=useState('');
  const [selectedReason,setSelectedReason]=useState('');

  useEffect(()=>{
    const element=dialog.current;
    if(element&&!element.open){element.showModal();heading.current?.focus();}
    let current=true;
    if(mode!=='remove'){
      void send('admin/listing-controls',{action:'status',listingId}).then(value=>{
        if(!current)return;
        if(value?.ok===true&&value.listingId===listingId) setState(value as ListingState);
        else setNote('Listing settings could not be verified.');
      }).catch(error=>{if(current)setNote(error instanceof Error?error.message:'Listing settings are unavailable.');});
    }
    return ()=>{current=false;if(element?.open)element.close();};
  },[listingId,mode]);

  function close(){if(!locked.current)onClose();}

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(locked.current)return;
    const chosen=mode==='remove'?reasons.find(([value])=>value===selectedReason)?.[1]:reason.trim();
    if(!chosen||chosen.length<3)return;
    if(mode==='edit'&&!state?.editScope||mode==='end'&&!state?.canEnd)return;
    const form=new FormData(event.currentTarget);
    const text=(key:string)=>String(form.get(key)??'').trim();
    locked.current=true;setBusy(true);setNote('');
    try{
      const result=mode==='remove'
        ?await send('admin/moderation',{action:'remove_listing',listingId,reason:chosen})
        :mode==='end'
          ?await send('admin/listing-controls',{action:'end_bid',listingId,reason:chosen})
          :await send('admin/listing-controls',{action:'edit',listingId,reason:chosen,revision:state?.revision,description:text('description')||null,
            ...(state?.editScope==='fixed'?{brand:text('brand'),modelName:text('modelName'),priceCents:Math.round(Number(text('price'))*100)}:{})});
      if(result?.ok!==true)throw new Error('The listing action could not be verified.');
      onFinished(mode==='edit'?'Listing changes saved.':mode==='end'
        ?'Bid ended. No winner awarded and no new payment started.':'Listing removed. Order records kept.',mode!=='edit');
    }catch(error){setNote(error instanceof Error?error.message:'Could not update the listing.');}
    finally{locked.current=false;setBusy(false);}
  }

  const title=mode==='edit'?'Edit listing':mode==='end'?'End Bid':'Remove listing';
  const formVisible=mode==='remove'||(mode==='edit'&&Boolean(state?.editScope))||(mode==='end'&&state?.canEnd===true);
  return <dialog ref={dialog} aria-labelledby={id} onCancel={event=>{event.preventDefault();close();}}
    className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-xl border border-orange-600/70 bg-zinc-950 p-4 text-white backdrop:bg-black/75 sm:p-5">
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 ref={heading} id={id} tabIndex={-1}>{title}</h2>
        <button type="button" className="min-h-11" onClick={close} disabled={busy}>Close</button>
      </div>
      {state&&<p className="muted wrap-break-word text-sm">{state.brand} {state.modelName} · {dollars(state.priceCents)}</p>}
      {mode!=='remove'&&!state&&!note&&<p role="status">Checking the current listing…</p>}
      {mode==='edit'&&state?.editScope===null&&
        <p role="status">This listing’s status, bids, or order history locks its details. No changes can be made here.</p>}
      {mode==='end'&&state&&!state.canEnd&&<p role="status">There is no open bid to end on this listing.</p>}
      {formVisible&&<form className="space-y-3" onSubmit={submit}>
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          {mode==='edit'&&<>
            {state?.editScope==='fixed'?<div className="grid min-w-0 gap-2 sm:grid-cols-2">
              <label className="block min-w-0">Brand<input name="brand" defaultValue={state.brand} maxLength={64} required/></label>
              <label className="block min-w-0">Model<input name="modelName" defaultValue={state.modelName} maxLength={100} required/></label>
              <label className="block min-w-0">Price (USD)<input name="price" type="number" min="5" max="10000" step=".01" defaultValue={(state.priceCents/100).toFixed(2)} required/></label>
            </div>:<p className="muted text-sm">Only the description can change before the first bid. The title, price and schedule stay locked.</p>}
            <label className="block min-w-0">Description<textarea name="description" className="w-full" defaultValue={state?.description??''} maxLength={2000} rows={4}/></label>
          </>}
          {mode==='end'&&<p className="text-sm">This closes the bid and removes its public card. It will not award a winner or start a payment. Existing bids, orders and payments already in progress stay on record.</p>}
          {mode==='remove'?<>
            <p className="text-sm">This hides the listing for a rules violation. Order and bid history stays on record.</p>
            <label className="block min-w-0">Removal reason<select required value={selectedReason} onChange={event=>setSelectedReason(event.target.value)}>
              <option value="">Choose a reason</option>
              {reasons.map(([value,label])=><option key={value} value={value}>{label}</option>)}
            </select></label>
          </>:<label className="block min-w-0">Reason<input minLength={3} maxLength={240} required value={reason} onChange={event=>setReason(event.target.value)}/></label>}
          <button type="submit" disabled={mode==='remove'?!selectedReason:reason.trim().length<3} className="min-h-11 border-orange-600 text-orange-200">
            {busy?'Saving…':mode==='edit'?'Save changes':mode==='end'?'Confirm End Bid':'Confirm removal'}
          </button>
        </fieldset>
      </form>}
      {note&&<p role="alert" className="wrap-break-word text-sm">{note}</p>}
    </div>
  </dialog>;
}
