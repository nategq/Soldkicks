'use client';
import {useEffect,useRef,useState} from 'react';
import DirectAuctionWinnerAuthentication from '@/components/DirectAuctionWinnerAuthentication';
import {readSandboxBidControls,sandboxWinnerSeat} from '@/lib/soldkicks-sandbox-winner-ui.mjs';
import {auctionClockAtReceipt,liveAuctionDurations,liveAuctionIncrements,liveAuctionTimerModes,parseAuctionDollarAmount} from '@/lib/soldkicks-multi-seller-live-panel-contract.mjs';
import {dollars} from '@/lib/market';
import type {buildMultiSellerSandboxBrowser} from '@/lib/soldkicks-multi-seller-auction-sandbox-browser.mjs';

type State=NonNullable<Awaited<ReturnType<ReturnType<typeof buildMultiSellerSandboxBrowser>['view']>>>;
const api='/api/live/direct-auction-sandbox/room';
const modeLabel={sudden_death:'Sudden Death',anti_snipe:'Anti-Snipe (+5s)'};
type BidIntent={roundId:string;bidId:string}&({action:'bid';amountCents:number}|{action:'max_bid';maxCents:number});
const definitiveBidFailure=new Set(['not_a_raise','closed','not_ready','verification_required','conflict','invalid_max','max_too_low']);
export default function BrowserRoom({initial}:{initial:State}){
 const [x,setX]=useState(initial),[lot,setLot]=useState(''),[price,setPrice]=useState(''),[busy,setBusy]=useState(false),[note,setNote]=useState('');
 const [mode,setMode]=useState<(typeof liveAuctionTimerModes)[number]>('sudden_death');
 const [duration,setDuration]=useState<(typeof liveAuctionDurations)[number]>(30);
 const [increment,setIncrement]=useState<(typeof liveAuctionIncrements)[number]>(100);
 const [pendingBid,setPendingBid]=useState<BidIntent|null>(null);
 const [clock,setClock]=useState(0),received=useRef(Date.now()),returned=useRef(false),settlementCheck=useRef({roundId:'',at:0,inFlight:false});
 const checkInFlight=useRef(false),posting=useRef(false),clockSample=useRef<{roundId:string;serverClock:number;receivedAt:number}|null>(null);
 const phase=readSandboxBidControls(x);
 useEffect(()=>{if(!x.payments)return;const timer=window.setInterval(()=>setClock(Date.now()-received.current),500);
   return ()=>window.clearInterval(timer);},[x.payments]);
 useEffect(()=>{if(!x.payments)return;const t=window.setInterval(()=>{if(!posting.current)void refresh().catch(()=>undefined);},
   phase.enhancedBidding&&x.state==='open'?750:2500);
   return ()=>window.clearInterval(t);});
 useEffect(()=>{
   if(returned.current||!x.payments||x.role!=='buyer'||x.state!=='preparing'||!('roundId' in x))return;
   const u=new URL(window.location.href);
   if(u.searchParams.get('auctionCard')!=='complete')return;
   returned.current=true;u.searchParams.delete('auctionCard');window.history.replaceState(null,'',u.pathname+u.search);
   void run({action:'verify',roundId:x.roundId});
 });
 useEffect(()=>{
   if(!x.payments||x.state!=='settling'||!('roundId' in x))return;
   const now=Date.now(),last=settlementCheck.current;
   if(last.roundId===x.roundId&&(last.inFlight||now-last.at<10000))return;
   const check={roundId:x.roundId,at:now,inFlight:true};
   settlementCheck.current=check;
   // Only locators are sent. The worker locks the due round and selects the winning bid.
   void fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({action:'settle_due',roomId:x.roomId,roundId:x.roundId})})
     .catch(()=>undefined).finally(()=>{check.inFlight=false;});
 },[x]);
 async function refresh(){
   if(checkInFlight.current)return;
   checkInFlight.current=true;
   try{
     const r=await fetch(api+'?roomId='+encodeURIComponent(initial.roomId),{cache:'no-store'});
     if(!r.ok)throw Error();
     const v=await r.json();
     if(v?.roomId!==initial.roomId||v.role!==initial.role||v.testMode!==true||typeof v.canBid!=='boolean'||(!initial.payments&&v.canBid))throw Error();
     const now=Date.now(), observed=Date.parse(v.serverNow);
     if(v.state==='open'&&typeof v.roundId==='string'&&Number.isFinite(observed)){
       const previous=clockSample.current?.roundId===v.roundId?clockSample.current:null;
       const serverClock=auctionClockAtReceipt(previous,observed,now);
       clockSample.current={roundId:v.roundId,serverClock,receivedAt:now};
       v.serverNow=new Date(serverClock).toISOString();
     }else{clockSample.current=null;}
     received.current=now;setClock(0);setX(v);
   }finally{checkInFlight.current=false;}
 }
 async function run(action?:Record<string,unknown>){
   if(posting.current)return;
   posting.current=true;setBusy(true);setNote('');
   try{
     if(action){
       const r=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...action,roomId:initial.roomId})});
       const result=await r.json();
       const bidWrite=action.action==='bid'||action.action==='max_bid';
       if(bidWrite&&((r.ok&&['accepted','max_saved'].includes(result.state))||
         ([400,409].includes(r.status)&&definitiveBidFailure.has(result.state))))
         setPendingBid(null);
       if(!r.ok&&!definitiveBidFailure.has(result.state))throw Error();
       if(result.state==='setup'){
         const url=new URL(result.url);
         if(url.origin!=='https://checkout.stripe.com'||url.username||url.password)throw Error();
         window.location.assign(url.href);return;
       }
       if(r.ok&&['accepted','max_saved'].includes(result.state))
         setNote(action.action==='max_bid'?'Private test maximum saved.':'Test bid accepted.');
       if(result.state==='closed_entry_review')setNote('Round closed. A test entry authorization still needs operator review.');
       if(definitiveBidFailure.has(result.state)||['awaiting_buyers','preparation_expired','pending','not_ready','verification_pending','verification_required','not_a_raise','conflict','review'].includes(result.state))
         setNote('Not completed: '+String(result.state).replaceAll('_',' ')+'. Check the current test status before retrying.');
     }
     await refresh();
   }catch{setNote(action?.action==='bid'||action?.action==='max_bid'
     ?'This test bid could not be confirmed. Retry the same bid before submitting another.'
     :'This rehearsal action could not be confirmed. Refresh status to try again.');}
   finally{posting.current=false;setBusy(false);}
 }
 const remaining=x.state==='open'&&'endsAt' in x&&x.endsAt&&x.serverNow?Math.max(0,Math.ceil((Date.parse(x.endsAt)-Date.parse(x.serverNow)-clock)/1000)):null;
 const liveRound='roundId' in x&&typeof x.roundId==='string'?x.roundId:null;
 const sameBid=pendingBid?.roundId===liveRound?pendingBid:null;
 const next='nextCents' in x&&typeof x.nextCents==='number'?x.nextCents:null;
 const minMax=next===null?null:Math.max(next,(phase.yourMaxCents??0)+1);
 const bidAllowed=x.payments&&x.role==='buyer'&&x.canBid&&x.state==='open'&&'readyToBid' in x&&x.readyToBid&&remaining!==null&&remaining>0;
 const winnerSeat=sandboxWinnerSeat(x,initial.roomId);
 return <section className="panel mx-auto max-w-3xl space-y-4">
   <h1>Private auction rehearsal</h1>
   <p>{x.role==='seller'?'Seller test seat':'Buyer test seat'} · {x.payments?'Stripe Sandbox only. Use test cards and fabricated shipping details.':'No bidding or card payments from this page.'}</p>
   <p role="status">{x.state==='idle'?'No auction draft yet':x.state==='preparing'?'Draft prepared · No countdown':x.state}</p>
   {'nextCents' in x&&x.nextCents!==null&&<p>Next amount: {dollars(x.nextCents)}</p>}
   {'readyCount' in x&&typeof x.readyCount==='number'&&<p>{x.readyCount} of 2 test buyers ready</p>}
   {x.role==='seller'&&['idle','closed'].includes(x.state)&&x.lots.length>0&&<form className="space-y-3" onSubmit={e=>{
     e.preventDefault();
     const amount=parseAuctionDollarAmount(price);
     if(!lot||amount===null)return;
     void run({action:'prepare',listingId:lot,openingCents:amount,
       ...(phase.enhancedBidding?{timerMode:mode,durationSeconds:duration,incrementCents:increment}:{})});
   }}>
     <label>Queued test sneaker<select value={lot} onChange={e=>setLot(e.target.value)} required>
       <option value="">Select a sneaker</option>{x.lots.map((l:{id:string;label:string})=><option value={l.id} key={l.id}>{l.label}</option>)}
     </select></label>
     <label>Opening bid (USD)<input type="number" min="5" max="10000" step=".01" value={price} onChange={e=>setPrice(e.target.value)} required/></label>
     {phase.enhancedBidding&&<fieldset className="grid gap-2 sm:grid-cols-3">
       <legend>Test timer and bidding</legend>
       <label>Timer mode<select value={mode} onChange={e=>{
         const value=liveAuctionTimerModes.find(v=>v===e.target.value);if(value)setMode(value);
       }}>{liveAuctionTimerModes.map(value=><option key={value} value={value}>{modeLabel[value]}</option>)}</select></label>
       <label>Duration<select value={duration} onChange={e=>{
         const value=liveAuctionDurations.find(v=>v===Number(e.target.value));if(value)setDuration(value);
       }}>{liveAuctionDurations.map(value=><option key={value} value={value}>{value} seconds</option>)}</select></label>
       <label>Bid increment<select value={increment} onChange={e=>{
         const value=liveAuctionIncrements.find(v=>v===Number(e.target.value));if(value)setIncrement(value);
       }}>{liveAuctionIncrements.map(value=><option key={value} value={value}>{dollars(value)}</option>)}</select></label>
     </fieldset>}
     <button className="primary" type="submit" disabled={busy||!lot}>Prepare test draft</button>
   </form>}
   {x.role==='seller'&&x.state==='preparing'&&'roundId' in x&&<button type="button" className="button" disabled={busy}
     onClick={()=>void run({action:'cancel',roundId:x.roundId})}>Cancel test draft</button>}
   {x.payments&&x.role==='seller'&&['settling','closed'].includes(x.state)&&'roundId' in x&&
     <button type="button" className="button" disabled={busy}
       onClick={()=>void run({action:'close_empty',roundId:x.roundId})}>Close without an accepted bid</button>}
   {phase.timerMode&&<p>{modeLabel[phase.timerMode]} · {phase.durationSeconds}s · {dollars(phase.incrementCents??100)} increments</p>}
   {remaining!==null&&<p role="timer" aria-label="Test time left">Test timer: {remaining}s</p>}
   {x.payments&&x.role==='seller'&&x.state==='preparing'&&'roundId' in x&&<button type="button" className="primary"
     disabled={busy||!('readyCount' in x)||x.readyCount!==2} onClick={()=>void run({action:'start',roundId:x.roundId})}>Start test countdown</button>}
   {x.payments&&x.role==='buyer'&&x.canBid&&'roundId' in x&&x.state==='preparing'&&<>
      {'cardReady' in x&&x.cardReady?<p>Test card verified</p>:<form onSubmit={e=>{e.preventDefault();
        void run({action:'setup',roundId:x.roundId,consentVersion:'soldkicks-direct-auction-card-v1'});}}>
        <label><input type="checkbox" required/> Save my test card for this auction. I authorize the final test charge only if I win. Bidding does not place a hold.</label>
        <button type="submit" className="primary" disabled={busy}>Continue to Stripe Sandbox</button>
        <button type="button" className="button" disabled={busy} onClick={()=>void run({action:'verify',roundId:x.roundId})}>Verify test card</button>
      </form>}
      {'cardReady' in x&&x.cardReady&&(!('shippingReady' in x)||!x.shippingReady)&&<form className="space-y-2" onSubmit={e=>{
        e.preventDefault();const f=new FormData(e.currentTarget);const get=(k:string)=>String(f.get(k)??'').trim();
        void run({action:'shipping',roundId:x.roundId,address:{name:get('name'),address:{country:'US',line1:get('line1'),
          city:get('city'),state:get('state').toUpperCase(),postal_code:get('postal_code')}}});
      }}>
       <p>Enter a fabricated U.S. test address only. No item is shipped.</p>
       <label>Test name<input name="name" required maxLength={100}/></label>
       <label>Test street<input name="line1" required maxLength={100}/></label>
       <label>Test city<input name="city" required maxLength={80}/></label>
       <label>Test state<input name="state" required pattern="[A-Za-z]{2}"/></label>
       <label>Test ZIP<input name="postal_code" required pattern="[0-9]{5}(-[0-9]{4})?"/></label>
       <button type="submit" className="primary" disabled={busy}>Save test shipping</button>
      </form>}
      {x.readyToBid&&<p>Ready to bid when the host starts.</p>}
   </>}
   {bidAllowed&&liveRound&&next!==null&&!sameBid&&
     <button type="button" className="primary min-h-11" disabled={busy} onClick={()=>{
       if(posting.current)return;
       const intent:BidIntent={action:'bid',roundId:liveRound,bidId:crypto.randomUUID(),amountCents:next};
       setPendingBid(intent);void run(intent);
     }}>Place test bid at {dollars(next)}</button>}
   {phase.yourMaxCents!==null&&<p>Your private test maximum: {dollars(phase.yourMaxCents)}{phase.leading?' · You’re leading':''}</p>}
   {phase.timerMode&&bidAllowed&&liveRound&&minMax!==null&&minMax<=1_000_000&&!sameBid&&
     <form className="flex flex-wrap items-end gap-2" key={liveRound} onSubmit={e=>{
       e.preventDefault();
       const amount=parseAuctionDollarAmount(new FormData(e.currentTarget).get('maxBid'));
       if(posting.current||amount===null||amount<minMax)return;
       const intent:BidIntent={action:'max_bid',roundId:liveRound,bidId:crypto.randomUUID(),maxCents:amount};
       setPendingBid(intent);void run(intent);
     }}>
       <label>Maximum test bid (USD)<input name="maxBid" type="number" inputMode="decimal"
         min={(minMax/100).toFixed(2)} max="10000" step=".01" required/></label>
       <button type="submit" className="button min-h-11" disabled={busy}>Save test max bid</button>
     </form>}
   {sameBid&&<button type="button" className="button min-h-11" disabled={busy} onClick={()=>void run(sameBid)}>Check previous test bid</button>}
   {winnerSeat&&<DirectAuctionWinnerAuthentication {...winnerSeat} sandbox />}
   <button type="button" className="button" disabled={busy} onClick={()=>void run()}>Refresh status</button>
   {note&&<p role="alert">{note}</p>}
 </section>;
}
