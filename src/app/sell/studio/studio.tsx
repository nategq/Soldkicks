'use client';
import HomeLink from '@/components/HomeLink';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {BroadcastCamera,useBroadcast} from '@/components/BroadcastContext';
import Image from 'next/image';
import {useClock} from '@/components/ListingCard';
import LivePaymentRecovery from '@/components/LivePaymentRecovery';
import LiveAuctionPayment from '@/components/LiveAuctionPayment';
import LiveChat from '@/components/LiveChat';
import {LiveRoomMerchHost} from '@/components/LiveRoomMerch';
import DirectAuctionPanel from '@/components/DirectAuctionPanel';
import MultiSellerAuctionPanel from '../../live/[streamId]/MultiSellerAuctionPanel';
import RecentAuctionFailureNotice from './RecentAuctionFailureNotice';
import ListingForm from '../post/form';
import {browserDb} from '@/lib/browser';
import {dollars,listingSize,send,type Room} from '@/lib/market';
import {canPin,loadInventory,type InventoryItem} from '@/lib/studio-inventory';

function Broadcast({room,inventory,onStatus,onRefresh,sellerId,directAuctionPanel,liveMultiSeller}:{sellerId:string;directAuctionPanel:boolean;liveMultiSeller:boolean;room:Room;inventory:InventoryItem[];onStatus:(status:string)=>void;onRefresh:()=>Promise<void>}){
  const {session,connect,markLive,disconnect}=useBroadcast();
  const activeSession=session?.roomId===room.id?session:null;
  const video=useRef<HTMLVideoElement>(null);
  const attachVideo=useCallback((element:HTMLVideoElement|null)=>{video.current=element;},[]);
  const getBroadcastVideo=useCallback(()=>video.current,[]);
  const [smartScanEnabled,setSmartScanEnabled]=useState(false);
  const disableSmartScan=useCallback(()=>setSmartScanEnabled(false),[]);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const [selection,setSelection]=useState('');
  const auctionForm=useRef<HTMLFormElement>(null);
  const [duration,setDuration]=useState('30');
  const [promo,setPromo]=useState(room.auction_promo??'');
  const now=useClock();
  const candidates=inventory.filter(item=>canPin(item)&&item.id!==room.pinned_listing_id);
  const listing=candidates.find(item=>item.id===selection);
  const canBroadcast=liveMultiSeller||inventory.some(item=>canPin(item)&&item.photo_urls.length>0);

  const pinned=inventory.find(item=>item.id===room.pinned_listing_id&&item.listing_type==='live_auction');
  const remaining=pinned?.ends_at&&now!==null?Math.max(0,Math.ceil((Date.parse(pinned.ends_at)-now)/1000)):null;
  const flashOpen=pinned?.status==='active'&&remaining!==0;
  const fixedFundedTimer=flashOpen&&pinned?.live_auto_payment&&Boolean(pinned.ends_at);
  const paymentItem=pinned&&!flashOpen&&pinned.live_auto_payment&&pinned.high_bid_cents!==null?pinned:null;

  const closedWithoutWinner=pinned?.live_auto_payment&&pinned.high_bid_cents===null&&remaining===0?pinned.id:null;
  useEffect(()=>{
    if(directAuctionPanel||!closedWithoutWinner||room.status!=='live')return;
    // Close observes the same server deadline as winner settlement. The worker
    // is the independent fallback if no live room is open or the request fails.
    void send('live-auction-auto',{listingId:closedWithoutWinner}).catch(()=>null);
  },[closedWithoutWinner,room.status,directAuctionPanel]);

  async function act(action:'camera'|'start'|'end'|'start_flash'|'end_flash',form?:FormData){
    if(directAuctionPanel&&(action==='start_flash'||action==='end_flash'))return;
    setBusy(true);
    setNote('');
    try{
      if(action==='camera'){
        await connect(room.id,room.status==='live');
      }else if(directAuctionPanel&&!liveMultiSeller&&action==='end'){
        const r=await fetch('/api/live/direct-auction',{method:'POST',credentials:'same-origin',redirect:'error',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'end_broadcast',roomId:room.id})});
        const result=await r.json();
        if(!r.ok||result.state!=='ended')throw Error(result.state==='auction_in_progress'
          ?'Finish the current auction before ending the broadcast.':'The auction room could not be ended.');
        try{await disconnect();}finally{onStatus('ended');}
      }else{
        const result=await send('rooms',{action,roomId:room.id,
          ...(action==='start_flash'?{
            listingId:listing?.id,seconds:duration==='open'?null:Number(duration),
            priceCents:Math.round(Number(form?.get('price'))*100),promo,
          }:{}),
          ...(action==='end_flash'?{listingId:pinned?.id}:{}),
        });
        if(action==='start'){markLive();onStatus('live');}
        if(action==='end'){try{await disconnect();}finally{onStatus('ended');}}
        if(action==='start_flash'||action==='end_flash'){
          await onRefresh();
          setSelection('');
          setNote(action==='start_flash'?'Flash bid started.':result.winningBidCents===null
            ?'Flash bid ended without a winner.'
            :'Winning bid awarded at '+dollars(result.winningBidCents)+(pinned?.live_auto_payment?'. Confirming payment.':'. The winner can pay from their profile.'));
        }
      }
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  async function pinScan(listingId:string,priceCents:number,seconds:number|null){
    if(directAuctionPanel)throw new Error('Use the direct auction controls for this room.');
    await send('rooms',{action:'start_flash',roomId:room.id,listingId,seconds,priceCents,promo});
    await onRefresh();
  }

  return <div className="space-y-4"><div className="panel space-y-4">
    {room.status!=='live'&&<fieldset className="space-y-2" disabled={busy}>
      <legend className="font-semibold">Live camera</legend>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="button min-h-11" aria-pressed={!smartScanEnabled}
          onClick={disableSmartScan}>Regular Live Camera</button>
        <button type="button" className="button min-h-11" aria-pressed={smartScanEnabled}
          onClick={()=>setSmartScanEnabled(true)}>SoldKicks SmartScan™ Camera</button>
      </div>
      <p className="muted text-sm">{smartScanEnabled?'Recognition starts when you go live.':'Broadcast without automatic footwear recognition.'}</p>
    </fieldset>}
    <div className="flex flex-wrap gap-2">
      {!activeSession&&<button onClick={()=>act('camera')} disabled={busy}>Enable camera and microphone</button>}
      {room.status!=='live'&&<button disabled={!activeSession||busy||!canBroadcast} className="primary" onClick={()=>act('start')}>Start Broadcast</button>}
    </div>
    {!liveMultiSeller&&typeof room.auction_promo==='string'&&<label>Live Auction Promo Message <span className="muted">(optional)</span>
      <input value={promo} onChange={event=>setPromo(Array.from(event.target.value).slice(0,40).join(''))}
        placeholder="🔥 Live Auction — Bid Now!" aria-describedby="live-promo-help"/>
      <small id="live-promo-help" className="muted">Up to 40 characters. Emojis welcome. Shown when you start the next auction.</small>
    </label>}
    {activeSession&&<BroadcastCamera session={activeSession} onVideo={attachVideo}/>}
    {room.status==='live'&&activeSession?.live&&<button type="button" className="button min-h-11"
      aria-pressed={smartScanEnabled} onClick={()=>setSmartScanEnabled(value=>!value)}>
      {smartScanEnabled?'Turn SmartScan™ off':'Turn SmartScan™ on'}
    </button>}
    {!directAuctionPanel&&room.status==='live'&&<section aria-labelledby="studio-payment-heading" className="space-y-2 rounded-xl border border-zinc-700 p-3">
      <h2 id="studio-payment-heading" className="text-base font-bold">Auction Payments</h2>
      {paymentItem&&<>
        <p className="break-words text-sm font-semibold">
          {paymentItem.brand} {paymentItem.model_name} · {dollars(paymentItem.high_bid_cents!)}
        </p>
        <LiveAuctionPayment key={paymentItem.id+'-'+paymentItem.ends_at} listingId={paymentItem.id}
          seller onRestart={()=>void onRefresh()}/>
      </>}
      <LivePaymentRecovery roomId={room.id} exceptListingId={paymentItem?.id}
        emptyMessage={paymentItem?undefined:'Payment status will appear here when an auction ends.'} onRestart={()=>void onRefresh()}/>
    </section>}
    <button disabled={busy||fixedFundedTimer} onClick={()=>act('end')}>End Stream</button>
    {!canBroadcast&&room.status!=='live'&&<p role="status">Queue a live-only sneaker with at least one photo before going live.</p>}
    {!directAuctionPanel&&room.status==='live'&&<>
      {pinned&&<section className="space-y-2">
        <h3 className="font-bold">{pinned.brand} {pinned.model_name}</h3>
        <p>{pinned.status==='sold'?'Sold':flashOpen?(remaining===null?'Open · No Timer':remaining+' seconds remaining')
          :pinned.high_bid_cents!==null?(pinned.live_auto_payment?'Auction closed':'Winner awarded · Awaiting payment'):'Flash bid ended'}
          {pinned.high_bid_cents!==null&&' · '+dollars(pinned.high_bid_cents)}</p>
        {fixedFundedTimer&&<p className="muted text-sm">The highest approved bid wins when the timer ends.</p>}
        {flashOpen&&!fixedFundedTimer&&<button className="primary" disabled={busy} onClick={()=>act('end_flash')}>End Bid &amp; Award Winner Now</button>}
        {!flashOpen&&pinned.status==='active'&&pinned.high_bid_cents===null&&
          <button disabled={busy} onClick={()=>act('end_flash')}>Return sneaker to queue</button>}
      </section>}
      <form ref={auctionForm} onSubmit={event=>{event.preventDefault();void act('start_flash',new FormData(event.currentTarget));}}>
        <fieldset disabled={busy||flashOpen} className="grid gap-3">
          <label>Live queue<select value={listing?.id??''} onChange={e=>setSelection(e.target.value)} required><option value="">Select a sneaker</option>
            {candidates.map(item=><option key={item.id} value={item.id}>{item.brand} {item.model_name}</option>)}
          </select></label>
          {listing&&<label>Starting price (USD)<input key={listing.id} name="price" type="number" min="5" max="10000" step=".01" required defaultValue={(listing.price_cents/100).toFixed(2)}/></label>}
          <label>Flash bid duration<select value={duration} onChange={e=>setDuration(e.target.value)}>
            {[15,30,60].map(seconds=><option key={seconds} value={seconds}>{seconds} seconds</option>)}
            <option value="open">Open / No Timer</option>
          </select></label>
          <button className="primary" disabled={!listing}>Pin &amp; Start Flash Bid</button>
        </fieldset>
      </form>
    </>}
    <p role="status">{note}</p>
  </div>
    <ListingForm sellerId={sellerId} studio={{
      getVideoSource:activeSession?.live&&room.status==='live'&&smartScanEnabled?getBroadcastVideo:undefined,
      onScannerClose:disableSmartScan,
      canPin:!directAuctionPanel&&room.status==='live'&&!flashOpen&&!busy,
      pin:pinScan,
      auctionAction:(match,close)=>{
        if(directAuctionPanel||room.status!=='live'||flashOpen||busy||!match.styleCode)return null;
        const matches=candidates.filter(item=>item.style_code_sku?.toUpperCase()===match.styleCode?.toUpperCase());
        // A SKU may have several eligible sizes. Do not silently pick a variant.
        if(matches.length!==1)return null;
        return <button type="button" className="button min-h-11" onClick={()=>{
          setSelection(matches[0].id);close();
          requestAnimationFrame(()=>auctionForm.current?.scrollIntoView({block:'center'}));
        }}>Prepare Live Auction</button>;
      },
    }}/>
  </div>;
}

export default function Studio({inventory:initialInventory,initial,sellerId,directAuctionPanel=false,liveMultiSeller=false,liveMerch=false,liveModerationEnabled=false,recentEndedRoomId=null}:{recentEndedRoomId?:string|null;inventory:InventoryItem[];initial:Room|null;sellerId:string;directAuctionPanel?:boolean;liveMultiSeller?:boolean;liveMerch?:boolean;liveModerationEnabled?:boolean}){
  const [inventory,setInventory]=useState(initialInventory);
  const [room,setRoom]=useState(initial);
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const hasInventory=inventory.some(item=>canPin(item)&&item.photo_urls.length>0);
  const roomId=room?.id;
  const refreshAfterAction=useRef<()=>Promise<void>>(async()=>{});
  useEffect(()=>{
    const client=browserDb();
    let active=true;
    let inventoryVersion=0;
    let roomVersion=0;
    async function refreshInventory(){
      const version=++inventoryVersion;
      try{
        const items=await loadInventory(client,sellerId,true);
        if(active&&version===inventoryVersion)setInventory(items);
      }catch(error){console.error(error);}
    }
    async function refreshRoom(){
      if(!roomId)return;
      const version=++roomVersion;
      const {data}=await client.from('live_streams').select('*').eq('id',roomId).maybeSingle();
      if(active&&version===roomVersion&&data)setRoom(data);
    }
    const refresh=async()=>{await Promise.all([refreshInventory(),refreshRoom()]);};
    refreshAfterAction.current=refresh;
    const channel=client.channel('studio-'+sellerId)
      .on('postgres_changes',{event:'*',schema:'public',table:'sneaker_listings',filter:'seller_id=eq.'+sellerId},refresh);
    if(roomId)channel.on('postgres_changes',{event:'UPDATE',schema:'public',table:'live_streams',filter:'id=eq.'+roomId},refreshRoom);
    channel.subscribe(status=>{if(status==='SUBSCRIBED')refresh();});
    const poll=setInterval(refresh,10000);
    return ()=>{active=false;clearInterval(poll);void client.removeChannel(channel);};
  },[roomId,sellerId]);

  async function prepare(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const title=new FormData(event.currentTarget).get('title');
    setBusy(true);
    try{setRoom(await send('rooms',{action:'prepare',title}));}
    catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  async function prepareDirectAuction(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!directAuctionPanel||!room||room.status!=='live'||busy)return;
    const fields=new FormData(event.currentTarget);
    const listingId=String(fields.get('listingId')??'');
    const dollars=String(fields.get('openingBid')??'');
    if(!inventory.some(item=>item.id===listingId&&canPin(item)&&item.photo_urls.length>0&&item.stream_id===null)||
      !/^\d+(?:\.\d{1,2})?$/.test(dollars))return;
    const openingBidCents=Math.round(Number(dollars)*100);
    if(!Number.isSafeInteger(openingBidCents)||openingBidCents<500||openingBidCents>1000000)return;
    setBusy(true);setNote('');
    try{
      const r=await fetch('/api/live/direct-auction',{method:'POST',credentials:'same-origin',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'prepare',roomId:room.id,listingId,openingBidCents})});
      const result=await r.json();
      if(!r.ok||!['preparing','existing_preparation'].includes(result.state))throw Error('Could not prepare this sneaker for auction.');
      setNote(result.state==='preparing'?'Auction prepared. Both buyers can now confirm their test card and shipping.'
        :'A sneaker is already prepared. Cancel that round before choosing another.');
      await refreshAfterAction.current();
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  const queuedDirect=inventory.filter(item=>canPin(item)&&item.photo_urls.length>0&&item.stream_id===null&&item.product_category==='sneakers');
  return <section className="mx-auto max-w-3xl space-y-4"><h1>Seller Studio</h1>
    <nav aria-label="Studio navigation" className="flex flex-wrap gap-2"><HomeLink className="button">← Home</HomeLink><Link className="button" href="/sell">Seller Dashboard</Link>{room?.status==='live'&&<Link className="button" href={'/live/'+room.id}>Open Viewer Room</Link>}</nav>
    <section className="panel space-y-4">
      <h2>How to go live</h2>
      <ol className="list-decimal space-y-2 pl-5">
        <li><strong>Post a sneaker.</strong> Choose Live Stream Only and add at least one photo.</li>
        <li><strong>Prepare your room.</strong> Enter a title, then enable your camera and microphone and check the preview.</li>
        <li><strong>Start your broadcast.</strong> {liveMultiSeller?'Select Start Broadcast. When you’re ready, use the auction panel to choose a queued sneaker and start the countdown.':'Select Start Broadcast, then pin a queued sneaker and start a flash bid.'}</li>
      </ol>
      <Link href="/sell/post" className={!hasInventory?'button primary':'button'}>
        {!hasInventory?'Post Your First Sneaker':'Post Sneakers'}
      </Link>
    </section>
    {liveMultiSeller&&recentEndedRoomId&&recentEndedRoomId!==room?.id&&
      <RecentAuctionFailureNotice key={recentEndedRoomId} roomId={recentEndedRoomId}/>}
    {room&&room.status!=='ended'?<><h2>{room.title}</h2>{liveMultiSeller&&room.status==='live'&&<MultiSellerAuctionPanel key={room.id} roomId={room.id} role="seller"/>}{directAuctionPanel&&!liveMultiSeller&&room.status==='live'&&<>
      {queuedDirect.length>0&&<form className="panel grid gap-3" onSubmit={prepareDirectAuction}>
        <h2>Prepare Auction</h2>
        <label>Queued sneaker<select name="listingId" className="block w-full" required defaultValue="">
          <option value="" disabled>Select a sneaker</option>
          {queuedDirect.map(item=><option key={item.id} value={item.id}>{item.brand} {item.model_name}</option>)}
        </select></label>
        <label>Opening bid (USD)<input className="block w-full" name="openingBid" type="number"
          inputMode="decimal" min="5" max="10000" step="0.01" required/></label>
        <button type="submit" className="primary min-h-11" disabled={busy}>Prepare Auction</button>
        <p role="status">{note}</p>
      </form>}
      <DirectAuctionPanel key={room.id} roomId={room.id} role="host"/>
    </>}<Broadcast key={room.id} directAuctionPanel={directAuctionPanel||liveMultiSeller} liveMultiSeller={liveMultiSeller} sellerId={sellerId} room={room} inventory={inventory} onRefresh={()=>refreshAfterAction.current()} onStatus={status=>{
      if(status==='ended')window.location.reload();
      else setRoom(current=>current?{...current,status}:current);
    }}/>{room.status==='live'&&<aside className="panel"><LiveChat room={room} userId={sellerId} phase12ModerationEnabled={liveModerationEnabled}/></aside>}</>:<form onSubmit={prepare} className="panel grid gap-4">
      <label>Room title<input name="title" maxLength={100} required/></label><button className="primary" disabled={busy}>Prepare room</button><p role="status">{note}</p>
    </form>}
    {liveMerch&&room&&room.status!=='ended'&&<LiveRoomMerchHost key={room.id} roomId={room.id}/>}
    <section className="space-y-3">
      <h2>Live sneaker inventory</h2>
      {inventory.length===0&&<p className="panel muted">You haven’t queued any live-only sneakers yet.</p>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {inventory.map(item=>{
          const pinned=room?.status==='live'&&room.pinned_listing_id===item.id;
          return <li key={item.id} className={`panel min-w-0 space-y-2 ${pinned?'ring-2 ring-emerald-400':''}`}>
            <h3 className="break-words font-bold">{item.brand} {item.model_name}</h3>
            <div className="grid grid-cols-4 gap-1">
              {item.photo_urls.map((url,index)=><a key={url} href={url} target="_blank" rel="noopener noreferrer" className={index===0?'col-span-4':''}>
                <Image unoptimized width={320} height={320} src={url} alt={item.model_name+' photo '+(index+1)} loading="lazy" className="aspect-square w-full rounded-lg object-cover"/>
              </a>)}
            </div>
            <p className="muted">{item.main_color??'Color unspecified'} · {listingSize(item)}</p>
            <p>{item.status!=='queued'&&dollars(item.high_bid_cents??item.price_cents)+' · '}<span className="capitalize">{item.status.replaceAll('_',' ')}</span></p>
            {pinned&&<p className="font-bold text-emerald-400">Pinned live</p>}
          </li>;
        })}
      </ul>
    </section>
  </section>;
}
