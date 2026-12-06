'use client';

import Image from 'next/image';
import Link from 'next/link';
import {useCallback,useEffect,useId,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {browserDb} from '@/lib/browser';

type Role='buyer'|'seller'|'admin';
type Listing={id:string;photoUrl:string|null;brand:string;model:string;size:string;condition:string;priceCents:number;listingUrl:string;shopUrl:string|null;available:boolean};
type Message={id:string;hasPhoto?:boolean;body:string;createdAt:string;author:{id:string;username:string;role:Role};replyTo:string|null;reactions:Record<string,number>;myReactions:string[];listing:Listing|null};
type ChatResponse={photoEnabled?:boolean;messages:Message[];nextCursor:string|null;viewerId:string;viewerRole?:Role};
type ListingChoice={id:string;brand:string;model:string;size:string};
const reactions=['👍','❤️','🔥','👟','😂','🙌'] as const;
const roles={buyer:'text-sky-200',seller:'text-orange-200',admin:'text-amber-200'};
const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export async function communityRequest<T>(path:string,init?:RequestInit):Promise<T>{
  const res=await fetch(path,{...init,cache:'no-store'});
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw new Error(typeof data?.error==='string'?data.error:'Community is temporarily unavailable.');
  return data as T;
}

function mentions(text:string):ReactNode {
  return text.split(/(^|\s)(@[a-zA-Z0-9_.-]{2,30})(?=\s|[,:!?]|$)/g).map((piece,index)=>index%3===2
    ?<Link key={index} href={'/members/'+encodeURIComponent(piece.slice(1))} className="font-semibold text-sky-200 underline">{piece}</Link>:piece);
}

function sameSitePath(path:string|null|undefined){
  return typeof path==='string'&&/^\/(?![/\\])[^\x00-\x20\\]*$/.test(path)?path:undefined;
}

function Product({item}:{item:Listing}){
  const listingUrl=sameSitePath(item.listingUrl);
  const shopUrl=sameSitePath(item.shopUrl);
  return <aside aria-label="Shared listing" className="my-1 flex flex-wrap gap-2 rounded-lg border border-sky-800 bg-zinc-950 p-2">
    {item.photoUrl&&<Image src={item.photoUrl} width={64} height={64} alt="" className="h-16 w-16 shrink-0 rounded object-cover" unoptimized/>}
    <div className="min-w-0 flex-1">
      <p className="break-words font-semibold">{item.brand} {item.model}</p>
      <p className="muted text-xs">{[item.size,item.condition].filter(Boolean).join(' · ')}</p>
      <p className="text-sm">{Number.isSafeInteger(item.priceCents)?usd.format(item.priceCents/100):null}{!item.available&&<span className="ml-2 text-orange-200">Not currently purchasable</span>}</p>
      <div className="flex flex-wrap gap-3 text-sm">
        {listingUrl&&<Link className="inline-flex min-h-11 items-center underline" href={listingUrl}>View Listing</Link>}
        {shopUrl&&<Link className="inline-flex min-h-11 items-center underline" href={shopUrl}>Visit Shop</Link>}
      </div>
    </div>
  </aside>;
}

async function preparePhoto(file:File){
  if(!file.type.startsWith('image/')||file.size>12*1024*1024)throw new Error('Choose a photo under 12 MB.');
  const url=URL.createObjectURL(file);
  try{
    const image=document.createElement('img');
    image.src=url;
    await image.decode();
    if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>48_000_000)throw new Error('Choose a smaller photo.');
    const scale=Math.min(1,1000/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const ctx=canvas.getContext('2d');
    if(!ctx)throw new Error('Could not prepare the photo.');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const encoded=canvas.toDataURL('image/jpeg',0.82).split(',')[1];
    if(!encoded||encoded.length>1_310_720)throw new Error('Choose a smaller photo.');
    return encoded;
  }finally{URL.revokeObjectURL(url);}
}
export default function Community(){
  const id=useId();
  const panel=useRef<HTMLDetailsElement>(null);
  const feed=useRef<HTMLDivElement>(null);
  const composer=useRef<HTMLTextAreaElement>(null);
  const mounted=useRef(false);
  const busyFetch=useRef(false);
  const refreshAgain=useRef(false);
  const historyLimit=useRef(25);
  const generation=useRef(0);
  const [open,setOpen]=useState(false);
  const [messages,setMessages]=useState<Message[]>([]);
  const [next,setNext]=useState<string|null>(null);
  const [viewer,setViewer]=useState<{id:string;role?:Role}>();
  const [body,setBody]=useState('');
  const [photoEnabled,setPhotoEnabled]=useState(false);
  const [photo,setPhoto]=useState<File>();
  const photoInput=useRef<HTMLInputElement>(null);
  const [reply,setReply]=useState<Message>();
  const [notice,setNotice]=useState('');
  const [pending,setPending]=useState(false);
  const [loading,setLoading]=useState(false);
  const [report,setReport]=useState<Message>();
  const [reason,setReason]=useState('');
  const [share,setShare]=useState(false);
  const [lastBlocked,setLastBlocked]=useState<Message['author']>();
  const [listing,setListing]=useState('');
  const [choices,setChoices]=useState<ListingChoice[]|null>(null);

  const refresh=useCallback(async function updateFeed(force=false){
    if(!mounted.current||(!force&&document.hidden))return;
    if(busyFetch.current){refreshAgain.current=true;return;}
    busyFetch.current=true;
    const current=generation.current;
    try{
      const data=await communityRequest<ChatResponse>('/api/community?limit='+historyLimit.current);
      if(!mounted.current||current!==generation.current)return;
      setViewer({id:data.viewerId,role:data.viewerRole});
      setPhotoEnabled(data.photoEnabled===true);
      setNext(historyLimit.current>=100?null:data.nextCursor);
      setMessages(data.messages);
    }catch(e){if(force&&mounted.current&&current===generation.current)setNotice(e instanceof Error?e.message:'Could not load messages.');}
    finally{
      busyFetch.current=false;
      if(refreshAgain.current){refreshAgain.current=false;void updateFeed(true);}
    }
  },[]);

  useEffect(()=>{
    if(!open)return;
    mounted.current=true;
    generation.current++;
    let timer:ReturnType<typeof setTimeout>|undefined;
    function schedule(){
      clearTimeout(timer);
      timer=setTimeout(()=>void refresh(),350);
    }
    void refresh(true);
    const poll=setInterval(()=>void refresh(),15000);
    document.addEventListener('visibilitychange',schedule);
    let subscription:(()=>void)|undefined;
    try{
      const db=browserDb();
      const channel=db.channel('community:'+id).on('postgres_changes',{event:'INSERT',schema:'public',table:'community_events'},schedule).subscribe();
      subscription=()=>{void db.removeChannel(channel);};
    }catch{/* The visibility-aware bounded poll remains available. */}
    return ()=>{mounted.current=false;clearTimeout(timer);clearInterval(poll);document.removeEventListener('visibilitychange',schedule);subscription?.();};
  },[open,refresh,id]);

  async function older(){
    if(!next||loading)return;
    setLoading(true);
    try{
      historyLimit.current=Math.min(100,historyLimit.current+25);
      await refresh(true);
    }catch(e){setNotice(e instanceof Error?e.message:'Could not load older messages.');}
    finally{setLoading(false);}
  }

  async function act(payload:object){
    if(pending)return false;
    setPending(true);
    setNotice('');
    try{
      await communityRequest('/api/community',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      await refresh(true);
      return true;
    }catch(e){setNotice(e instanceof Error?e.message:'Could not update Community.');return false;}
    finally{setPending(false);}
  }

  async function startShare(){
    setShare(value=>!value);
    if(choices!==null)return;
    try{const data=await communityRequest<{listings:ListingChoice[]}>('/api/community/listings');setChoices(data.listings);}
    catch{setChoices([]);}
  }

  async function sending(event:FormEvent){
    event.preventDefault();
    const typed=listing.trim();
    let listingId=typed;
    if(typed.startsWith('/marketplace?')){
      listingId=new URL(typed,window.location.origin).searchParams.get('listing')??'';
    }else if(typed.startsWith(window.location.origin+'/marketplace?')){
      listingId=new URL(typed).searchParams.get('listing')??'';
    }
    if(typed&&!uuid.test(listingId)){setNotice('Choose a published listing or paste its SoldKicks listing link.');return;}
    if(photo&&photoEnabled){
      if(pending)return;
      setPending(true);setNotice('');
      try{
        const image=await preparePhoto(photo);
        await communityRequest('/api/community/photos',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({body:body.trim(),replyTo:reply?.id,image})});
        setPhoto(undefined);if(photoInput.current)photoInput.current.value='';
        setBody('');setReply(undefined);setNotice('Photo sent.');await refresh(true);
      }catch(e){setNotice(e instanceof Error?e.message:'Could not share the photo.');}
      finally{setPending(false);}
      return;
    }
    if(!body.trim()&&!listingId)return;
    void act({action:'send',body:body.trim(),...(reply?{replyTo:reply.id}:{}),...(listingId?{listingId}:{})}).then(ok=>{
      if(ok){setBody('');setReply(undefined);setListing('');setShare(false);setNotice('Message sent.');feed.current?.scrollTo({top:0});}
    });
  }

  function close(){
    if(!panel.current)return;
    panel.current.open=false;
    panel.current.querySelector('summary')?.focus({preventScroll:true});
  }

  const sorted=[...messages].sort((a,b)=>b.id.length-a.id.length||b.id.localeCompare(a.id));
  const byId=new Map(messages.map(item=>[item.id,item]));
  const seller=viewer?.role==='seller'||viewer?.role==='admin'||messages.some(m=>m.author.id===viewer?.id&&m.author.role==='seller');
  return <details ref={panel} className="panel space-y-3 border-sky-800" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-2 rounded-md focus-visible:ring-2 focus-visible:ring-orange-300">
      <span className="font-semibold">SoldKicks Community™ <span className="muted text-sm">· Live Chat</span></span>
      <span className="text-sm font-semibold text-sky-200">{open?'Hide Community Chat':'Join Community Chat'}</span>
    </summary>
    {open&&<section aria-label="SoldKicks Community live chat" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="muted text-sm">Newest messages first. Use @username to mention someone. Never share personal or payment details.</p>
        <button type="button" className="min-h-11" onClick={close}>Close chat</button>
      </div>
      <div ref={feed} tabIndex={0} aria-label="Community messages" className="max-h-[min(44dvh,26rem)] space-y-2 overflow-auto overscroll-contain rounded-lg border border-zinc-700 bg-zinc-950/70 p-2">
        {!sorted.length&&<p className="muted text-sm">{viewer?'No messages yet. Start the conversation.':'Loading messages…'}</p>}
        {sorted.map(m=>{
          const quoted=m.replyTo?byId.get(m.replyTo):undefined;
          return <article key={m.id} className="min-w-0 border-b border-zinc-800 p-1 pb-2">
            <header className="flex flex-wrap items-center gap-x-2">
              <Link href={'/members/'+encodeURIComponent(m.author.username)} className={'inline-flex min-h-9 items-center break-all font-semibold underline '+(roles[m.author.role]??'text-sky-200')}>@{m.author.username}</Link>
              <span className="rounded border border-zinc-600 px-1 text-xs capitalize">{m.author.role}</span>
              <time dateTime={m.createdAt} className="muted text-xs">{new Date(m.createdAt).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</time>
            </header>
            {m.replyTo&&<p className="muted truncate border-l-2 border-sky-700 pl-2 text-xs">{quoted?'Reply to @'+quoted.author.username+': '+quoted.body:'Reply to an earlier message'}</p>}
            {m.body&&<p className="whitespace-pre-wrap break-words text-sm">{mentions(m.body)}</p>}
            {m.hasPhoto&&/^\d+$/.test(m.id)&&<Image unoptimized loading="lazy"
              src={'/api/community/photos?id='+m.id} width={360} height={240}
              alt="Photo shared by a Community member" className="my-1 max-h-56 max-w-full rounded-lg object-contain object-left"/>}
            {m.listing&&<Product item={m.listing}/>}
            <div className="flex flex-wrap items-center gap-1">
              {reactions.map(emoji=><button key={emoji} type="button" disabled={pending} aria-label={'React '+emoji} aria-pressed={m.myReactions.includes(emoji)}
                className="min-h-10 min-w-10 p-1 text-xs" onClick={()=>void act({action:'react',messageId:m.id,emoji,active:!m.myReactions.includes(emoji)})}>{emoji}{m.reactions[emoji]? ' '+m.reactions[emoji]:''}</button>)}
              <button type="button" className="min-h-10 p-1 text-xs" onClick={()=>{setReply(m);composer.current?.focus({preventScroll:true});}}>Reply</button>
              {viewer?.id!==m.author.id&&<>
                <button type="button" className="min-h-10 p-1 text-xs" onClick={()=>{setReport(m);setReason('');}}>Report</button>
                <button type="button" className="min-h-10 p-1 text-xs" disabled={pending} onClick={()=>void act({action:'block',userId:m.author.id,active:true}).then(ok=>{if(ok){setLastBlocked(m.author);setMessages(list=>list.filter(item=>item.author.id!==m.author.id));setNotice('Member blocked.');}})}>Block</button>
              </>}
            </div>
          </article>;
        })}
        {next&&<button type="button" className="min-h-11" disabled={loading} onClick={()=>void older()}>Load older messages</button>}
      </div>
      {report&&<form className="flex flex-wrap items-end gap-2" onSubmit={event=>{event.preventDefault();void act({action:'report',messageId:report.id,reason:reason.trim()}).then(ok=>{if(ok){setReport(undefined);setNotice('Report sent to moderators.');}});}}>
        <label className="min-w-0 flex-1">Report @{report.author.username}
          <input className="w-full" value={reason} maxLength={300} required onChange={event=>setReason(event.currentTarget.value)} placeholder="Reason (no personal details)"/></label>
        <button className="min-h-11" disabled={pending}>Send report</button>
        <button type="button" className="min-h-11" onClick={()=>setReport(undefined)}>Cancel</button>
      </form>}
      <form onSubmit={sending} className="space-y-2">
        {reply&&<p className="text-sm">Replying to @{reply.author.username} <button type="button" className="min-h-10" onClick={()=>setReply(undefined)}>Cancel reply</button></p>}
        <label className="block" htmlFor={id+'-message'}>Message</label>
        <textarea ref={composer} id={id+'-message'} className="w-full resize-y" rows={2} maxLength={500} value={body} onChange={event=>setBody(event.currentTarget.value)} />
        {share&&(choices?.length
          ?<label className="block">Your published listing<select className="w-full" value={listing} onChange={e=>setListing(e.currentTarget.value)}>
            <option value="">Choose a listing</option>{choices.map(c=><option key={c.id} value={c.id}>{c.brand} {c.model} · {c.size}</option>)}
          </select></label>
          :<label className="block">Published SoldKicks listing link<input className="w-full" value={listing} onChange={e=>setListing(e.currentTarget.value)} placeholder="/marketplace?listing=…"/></label>)}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="primary min-h-11" disabled={pending||!viewer||(!body.trim()&&!listing&&!photo)}>Send</button>
          {photoEnabled&&<>
            <input ref={photoInput} type="file" accept="image/*" className="sr-only" aria-label="Choose Community photo"
              onChange={event=>{setPhoto(event.currentTarget.files?.[0]);setListing('');setShare(false);}}/>
            <button type="button" className="min-h-11" disabled={pending} onClick={()=>photoInput.current?.click()}>Add Photo</button>
            {photo&&<button type="button" className="min-h-11" disabled={pending}
              onClick={()=>{setPhoto(undefined);if(photoInput.current)photoInput.current.value='';}}>Remove Photo</button>}
          </>}
          {seller&&!photo&&<button type="button" className="min-h-11" aria-expanded={share} onClick={()=>void startShare()}>{share?'Hide listing sharing':'Share Listing'}</button>}
        </div>
      </form>
      {lastBlocked&&<button type="button" className="min-h-11" disabled={pending} onClick={()=>void act({action:'block',userId:lastBlocked.id,active:false}).then(ok=>{
        if(ok){setLastBlocked(undefined);setNotice('Member unblocked.');}
      })}>Undo block for @{lastBlocked.username}</button>}
      <p role="status" className="text-sm text-sky-100">{notice}</p>
    </section>}
  </details>;
}
