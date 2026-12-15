'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';
import DirectAuctionWinnerAuthentication from '@/components/DirectAuctionWinnerAuthentication';
import {dollars} from '@/lib/market';
import {auctionCheckoutUrl,auctionClockAtReceipt,liveAuctionDurations,liveAuctionIncrements,liveAuctionTimerModes,multiSellerLiveRoomEndpoint as endpoint,parseAuctionDollarAmount,readMultiSellerLivePanel} from '@/lib/soldkicks-multi-seller-live-panel-contract.mjs';

type View=NonNullable<ReturnType<typeof readMultiSellerLivePanel>>;
type PendingBid={roundId:string;bidId:string}&({action:'bid';amountCents:number}|{action:'max_bid';maxCents:number});
type AuctionClock={roundId:string;serverClock:number;receivedAt:number};
const maxCents=1_000_000;
const definitiveBidFailure=new Set(['not_a_raise','closed','not_ready','verification_required','conflict','invalid_max','max_too_low']);
const timerModeLabel={sudden_death:'Sudden Death',anti_snipe:'Anti-Snipe (+5s)'};
const labels:Record<string,string>={
 idle:'No active auction',preparing:'Getting ready to bid',open:'Bidding is open',closed:'Bidding has closed',
 settling:'Verifying the winner’s payment',paid:'Auction paid',review:'Auction needs review',
 canceled:'Auction canceled',relisted:'The item can be auctioned again',no_bid:'No bids received',ended:'Auction ended',
};
const notes:Record<string,string>={
 accepted:'Bid accepted.',max_saved:'Maximum bid saved.',invalid_max:'Enter a valid maximum bid.',max_too_low:'Your maximum is below the latest minimum. Refresh and try again.',saved:'Shipping confirmed for this auction.',ready:'Card setup verified.',
 open:'Countdown started.',preparing:'Auction prepared. Give viewers time to get ready.',
 canceled:'Auction preparation canceled.',awaiting_buyers:'At least one buyer needs to finish setup before you start.',
 preparation_expired:'This preparation expired. Prepare another auction.',
 not_ready:'Finish card and shipping setup first.',not_a_raise:'Another bid changed the next amount. Refresh and bid again.',
 closed:'Bidding has closed.',conflict:'This auction changed. Refresh its status before retrying.',
 unavailable:'This auction action is unavailable.',verification_pending:'Stripe has not yet confirmed setup. Check card status.',
 verification_required:'Your card needs verification before bidding.',
 pending:'The action is still being verified. Don’t submit a separate payment.',
 review:'This action needs review. Don’t submit a separate payment.',
};

export default function MultiSellerAuctionPanel({roomId,role,quietUnavailable=false,verification=false}:{roomId:string;role:'buyer'|'seller';quietUnavailable?:boolean;verification?:boolean}){
 const [view,setView]=useState<View|null>(null),[elapsed,setElapsed]=useState(0),[busy,setBusy]=useState(false);
 const [notice,setNotice]=useState(''),[listing,setListing]=useState(''),[opening,setOpening]=useState(''),[pendingBid,setPendingBid]=useState<PendingBid|null>(null);
 const [timerMode,setTimerMode]=useState<(typeof liveAuctionTimerModes)[number]>('sudden_death');
 const [durationSeconds,setDurationSeconds]=useState<(typeof liveAuctionDurations)[number]>(30);
 const [incrementCents,setIncrementCents]=useState<(typeof liveAuctionIncrements)[number]>(100);
 const clockSample=useRef<AuctionClock|null>(null), fastPoll=useRef(false);
 const checking=useRef(false),mounted=useRef(false),baseline=useRef(0),refresh=useRef<null|(()=>Promise<void>)>(null);
 const returnRead=useRef(false),posting=useRef(false),mutation=useRef<AbortController|null>(null);
 useEffect(()=>{
   const control=new AbortController();mounted.current=true;clockSample.current=null;fastPoll.current=false;
   const query=new URLSearchParams({roomId});
   if(verification)query.set('verificationSeat',role);
   const load=async()=>{
     if(checking.current||control.signal.aborted)return;
     checking.current=true;
     try{
       const r=await fetch(endpoint+'?'+query,{
         signal:control.signal,cache:'no-store',credentials:'same-origin',redirect:'error'});
       const data=r.ok?readMultiSellerLivePanel(await r.json(),{roomId,role,verification}):null;
       if(!control.signal.aborted){
         const receivedAt=performance.now();
         baseline.current=receivedAt;
         fastPoll.current=data?.enhancedBidding===true&&data.state==='open';
         if(data?.roundId&&data.state==='open'){
           const previous=clockSample.current?.roundId===data.roundId?clockSample.current:null;
           const clock=auctionClockAtReceipt(previous,data.clock,receivedAt);
           clockSample.current={roundId:data.roundId,serverClock:clock,receivedAt};
           setView({...data,clock});
         }else{clockSample.current=null;setView(data);}
         setElapsed(0);
       }
     }catch{if(!control.signal.aborted)setView(null);}
     finally{checking.current=false;}
   };
   refresh.current=load;void load();
   let poll:number|undefined;
   function schedulePoll(){
     poll=window.setTimeout(async()=>{
       await load();
       if(!control.signal.aborted)schedulePoll();
     },fastPoll.current?750:2500);
   }
   if(!verification)schedulePoll();
   const clock=verification?undefined:window.setInterval(()=>setElapsed(Math.max(0,performance.now()-baseline.current)),200);
   return ()=>{mounted.current=false;control.abort();mutation.current?.abort();refresh.current=null;clearTimeout(poll);clearInterval(clock);};
 },[roomId,role,verification]);

 async function send(action:Record<string,unknown>){
   if(verification||posting.current)return;
   posting.current=true;const ctl=new AbortController();mutation.current=ctl;
   setNotice('');setBusy(true);
   try{
     const r=await fetch(endpoint,{method:'POST',body:JSON.stringify({...action,roomId}),
       credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},signal:ctl.signal});
     const result=await r.json();
     if(!mounted.current||ctl.signal.aborted)return;
     if(r.ok&&result?.state==='setup'&&action.action==='setup'){
       const url=auctionCheckoutUrl(result.url);
       if(!url)throw Error('Invalid checkout destination');
       window.location.assign(url);return;
     }
     const state=typeof result?.state==='string'?result.state:'';
     // Only definitive responses resolve a pending bid. A lost or ambiguous
     // response must never cause us to silently submit a larger second bid.
     const bidWrite=action.action==='bid'||action.action==='max_bid';
     if(bidWrite&&((r.ok&&['accepted','max_saved'].includes(state))||([400,409].includes(r.status)&&definitiveBidFailure.has(state))))
       setPendingBid(null);
     setNotice(r.ok&&state==='accepted'&&action.action==='max_bid'?notes.max_saved:Object.hasOwn(notes,state)?notes[state]:
       'Could not confirm this action. Check the auction status before retrying.');
   }catch{
     if(mounted.current&&!ctl.signal.aborted)setNotice(action.action==='bid'||action.action==='max_bid'
       ?'Couldn’t confirm that bid. Retry the same bid before placing another.'
       :action.action==='setup'?'Could not open Stripe. Try card setup again.':'Could not confirm this action. Check the auction status before retrying.');
   }finally{
     posting.current=false;
     if(mounted.current&&!ctl.signal.aborted){setBusy(false);await refresh.current?.();}
   }
 }

 const liveRound=view?.roundId,preparing=view?.state==='preparing';
 useEffect(()=>{
   if(verification||role!=='buyer'||!liveRound||!preparing||returnRead.current)return;
   const current=new URL(window.location.href),returned=current.searchParams.get('auctionCard');
   if(returned!=='complete'&&returned!=='canceled')return;
   returnRead.current=true;current.searchParams.delete('auctionCard');
   window.history.replaceState(window.history.state,'',current.pathname+current.search+current.hash);
   if(returned==='complete')queueMicrotask(()=>void send({action:'verify',roundId:liveRound}));
   else queueMicrotask(()=>setNotice('Card setup canceled. Continue to Stripe when you’re ready.'));
   // Only a matching prepared round consumes the same-origin return flag.
   // eslint-disable-next-line react-hooks/exhaustive-deps
 },[liveRound,preparing,role,verification]);

 if(!view)return quietUnavailable?null:<p role="status">Auction controls are not available right now. You can still watch and chat.</p>;
 const seconds=view.state==='open'?Math.max(0,Math.ceil((view.end-view.clock-elapsed)/1000)):null;
 const sameBid=pendingBid?.roundId===liveRound?pendingBid:null;
 const startAllowed=role==='seller'&&preparing&&view.payments&&view.readyCount>=1;
 const minimumMax=view.nextCents===null?null:Math.max(view.nextCents,(view.yourMaxCents??0)+1);
 const canPlaceBid=role==='buyer'&&Boolean(liveRound)&&view.readyToBid&&seconds!==null&&seconds>0&&view.nextCents!==null&&!sameBid;
 function saveShipping(ev:FormEvent<HTMLFormElement>){
   ev.preventDefault();
   if(!view?.cardReady||!view.roundId||!view.canBid)return;
   const data=new FormData(ev.currentTarget),get=(name:string)=>String(data.get(name)??'').trim(),line2=get('line2');
   void send({action:'shipping',roundId:view.roundId,address:{name:get('name'),address:{
     line1:get('line1'),...(line2?{line2}:{}),city:get('city'),state:get('state').toUpperCase(),postal_code:get('postal'),country:'US',
   }}});
 }
 return <section className="panel min-w-0 space-y-3" aria-label={verification?'Auction browser verification':'Paid live auction'}>
   <h2 className="text-base font-semibold text-sky-300">Live auction</h2>
   {view.listingLabel&&<p className="wrap-break-word font-medium">{view.listingLabel}</p>}
   <p role="status">{seconds===0?'Time is up. Checking auction status…':labels[view.state]}</p>
   {view.sellerPaymentFailure&&<p role="alert" className="text-sm text-orange-200">
     {view.sellerPaymentFailure==='relist_ready'
       ? 'The winner’s payment did not go through. The item is back in your queue and can be auctioned again.'
       : 'The winner’s payment did not go through. Wait for the item to return to your queue before auctioning it again.'}
   </p>}
   {view.timerMode&&view.durationSeconds&&<p className="text-sm">{timerModeLabel[view.timerMode]} · {view.durationSeconds}s{view.incrementCents?` · ${dollars(view.incrementCents)} increments`:''}</p>}
   {seconds!==null&&<p role="timer" aria-label="Time left">{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</p>}
   {view.nextCents!==null&&(preparing||seconds!==null&&seconds>0)&&<p>Next bid: {dollars(view.nextCents)}</p>}
   {role==='seller'&&view.payments&&view.state==='idle'&&<form className="space-y-2" onSubmit={ev=>{
      ev.preventDefault();const amount=parseAuctionDollarAmount(opening);
      if(!view.lots.some(l=>l.id===listing)||amount===null)return;
      void send({action:'prepare',listingId:listing,openingCents:amount,
        ...(view.enhancedBidding?{timerMode,durationSeconds,incrementCents}:{})});
   }}>
     <label>Queued sneaker<select value={listing} onChange={ev=>setListing(ev.target.value)} required>
       <option value="">Choose a sneaker</option>{view.lots.map(l=><option value={l.id} key={l.id}>{l.label}</option>)}
     </select></label>
     <label>Opening bid (USD)<input type="number" min="5" max="10000" step=".01" required value={opening} onChange={ev=>setOpening(ev.target.value)}/></label>
     {view.enhancedBidding&&<fieldset className="grid gap-2 sm:grid-cols-3">
       <legend className="font-medium">Auction timer and bidding</legend>
       <label>Timer mode<select value={timerMode} onChange={ev=>{
         const mode=liveAuctionTimerModes.find(m=>m===ev.target.value);if(mode)setTimerMode(mode);
       }}>{liveAuctionTimerModes.map(mode=><option key={mode} value={mode}>{timerModeLabel[mode]}</option>)}</select></label>
       <label>Duration<select value={durationSeconds} onChange={ev=>{
         const seconds=liveAuctionDurations.find(d=>d===Number(ev.target.value));if(seconds)setDurationSeconds(seconds);
       }}>{liveAuctionDurations.map(seconds=><option key={seconds} value={seconds}>{seconds} seconds</option>)}</select></label>
       <label>Bid increment<select value={incrementCents} onChange={ev=>{
         const cents=liveAuctionIncrements.find(i=>i===Number(ev.target.value));if(cents)setIncrementCents(cents);
       }}>{liveAuctionIncrements.map(cents=><option key={cents} value={cents}>{dollars(cents)}</option>)}</select></label>
       <p className="text-sm sm:col-span-3">{timerMode==='anti_snipe'
         ?'An accepted bid in the last 3 seconds adds 5 seconds.'
         :'The timer ends as shown. Bids never extend it.'}</p>
     </fieldset>}
     <button type="submit" className="primary min-h-11" disabled={busy||!listing}>Prepare auction</button>
   </form>}
   {role==='seller'&&preparing&&(view.payments||verification)&&liveRound&&<>
     <p>{view.readyCount} {view.readyCount===1?'buyer':'buyers'} ready to bid</p>
     <div className="flex flex-wrap gap-2">
       <button type="button" className="primary min-h-11" disabled={busy||!startAllowed} onClick={()=>void send({action:'start',roundId:liveRound})}>Start auction countdown</button>
       <button type="button" className="button min-h-11" disabled={busy||verification} onClick={()=>void send({action:'cancel',roundId:liveRound})}>Cancel preparation</button>
     </div>
   </>}
   {view.canCancel&&!preparing&&liveRound&&
     <button type="button" className="button min-h-11" disabled={busy} onClick={()=>void send({action:'cancel',roundId:liveRound})}>Clear expired preparation</button>}
   {role==='buyer'&&preparing&&(view.canBid||verification)&&liveRound&&<>
     {!view.cardReady?<form className="space-y-2" onSubmit={ev=>{
       ev.preventDefault();const consent=new FormData(ev.currentTarget).get('auctionConsent');
       if(consent==='yes')void send({action:'setup',roundId:liveRound,consentVersion:'soldkicks-direct-auction-card-v1'});
     }}>
       <label className="flex items-start gap-2"><input type="checkbox" name="auctionConsent" value="yes" required disabled={verification}/>
         <span>Save my card for this auction. I authorize the final auction charge only if I win. Bidding does not place a hold.</span>
       </label>
       <div className="flex flex-wrap gap-2">
         <button type="submit" className="primary min-h-11" disabled={busy||verification}>Continue to Stripe to add a card</button>
         <button type="button" className="button min-h-11" disabled={busy||verification} onClick={()=>void send({action:'verify',roundId:liveRound})}>Check card status</button>
       </div>
     </form>:<p>Card verified</p>}
     {view.cardReady&&!view.shippingReady&&<form className="space-y-2" onSubmit={saveShipping}>
       <label>Recipient name<input name="name" autoComplete="shipping name" required maxLength={100}/></label>
       <label>Street address<input name="line1" autoComplete="shipping address-line1" required maxLength={100}/></label>
       <label>Apt or unit (optional)<input name="line2" autoComplete="shipping address-line2" maxLength={100}/></label>
       <label>City<input name="city" autoComplete="shipping address-level2" required maxLength={80}/></label>
       <label>State abbreviation<input name="state" autoComplete="shipping address-level1" required pattern="[A-Za-z]{2}"/></label>
       <label>ZIP code (US)<input name="postal" autoComplete="shipping postal-code" inputMode="numeric" required pattern="[0-9]{5}(-[0-9]{4})?"/></label>
       <button type="submit" className="primary min-h-11" disabled={busy}>Save shipping</button>
     </form>}
     {view.readyToBid&&<p>Ready to bid when the seller starts.</p>}
   </>}
   {canPlaceBid&&liveRound&&view.nextCents!==null&&
     <button type="button" className="primary min-h-11" disabled={busy} onClick={()=>{
       if(posting.current||view.nextCents===null)return;
       const intent:PendingBid={action:'bid',roundId:liveRound,bidId:crypto.randomUUID(),amountCents:view.nextCents};
       setPendingBid(intent);void send(intent);
     }}>Bid {dollars(view.nextCents)}</button>}
   {role==='buyer'&&view.enhancedBidding&&view.yourMaxCents!==null&&
     <p className="text-sm">Your private maximum: {dollars(view.yourMaxCents)}{view.state==='open'&&view.leading?' · You’re leading':''}</p>}
   {view.enhancedBidding&&view.timerMode&&canPlaceBid&&liveRound&&minimumMax!==null&&minimumMax<=maxCents&&
     <details className="space-y-2" key={liveRound}>
       <summary className="cursor-pointer font-medium">{view.yourMaxCents===null?'Set a max bid':'Raise your max bid'}</summary>
       <p className="text-sm">SoldKicks will bid for you up to this private limit. You pay only if you win. Shipping and any applicable tax are separate.</p>
       <form className="flex flex-wrap items-end gap-2" onSubmit={ev=>{
         ev.preventDefault();
         const amount=parseAuctionDollarAmount(new FormData(ev.currentTarget).get('maxBid'));
         if(posting.current||amount===null||amount<minimumMax)return;
         const intent:PendingBid={action:'max_bid',roundId:liveRound,bidId:crypto.randomUUID(),maxCents:amount};
         setPendingBid(intent);void send(intent);
       }}>
         <label>Maximum item bid (USD)<input name="maxBid" type="number" inputMode="decimal"
           required min={(minimumMax/100).toFixed(2)} max="10000" step=".01"/></label>
         <button type="submit" className="button min-h-11" disabled={busy}>Save max bid</button>
       </form>
     </details>}
   {sameBid&&<button type="button" className="button min-h-11" disabled={busy} onClick={()=>void send(sameBid)}>
     {sameBid.action==='max_bid'?'Check previous max bid':`Check previous ${dollars(sameBid.amountCents)} bid`}
   </button>}
   {!verification&&view.winnerSeat&&liveRound&&<DirectAuctionWinnerAuthentication roomId={roomId} roundId={liveRound} multiSeller/>}
   {!verification&&view.orderId&&<Link className="button min-h-11" href={'/orders/'+view.orderId}>View order and receipt</Link>}
   {notice&&<p role="status">{notice}</p>}
 </section>;
}
