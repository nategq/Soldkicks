'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import DirectAuctionWinnerAuthentication from '@/components/DirectAuctionWinnerAuthentication';
import {dollars} from '@/lib/market';
import {auctionMillisecondsLeft,directAuctionViewRequest,makeDirectAuctionBid,readDirectAuctionView} from '@/lib/soldkicks-direct-auction-panel-contract.mjs';

type View=NonNullable<ReturnType<typeof readDirectAuctionView>>;
type Intent=NonNullable<ReturnType<typeof makeDirectAuctionBid>>;
const endpoint='/api/live/direct-auction';

export default function DirectAuctionPanel({roomId,role,showSandboxReceipt=false,livePilot=false}:{roomId:string;role:'host'|'viewer';showSandboxReceipt?:boolean;livePilot?:boolean}){
  const [latest,setLatest]=useState<{view:View;at:number}|null>(null);
  const [elapsed,setElapsed]=useState(0);
  const [amount,setAmount]=useState('');
  const [busy,setBusy]=useState(false);
  const [consentedRound,setConsentedRound]=useState<string|null>(null);
  const [notice,setNotice]=useState('');
  const pending=useRef<Intent|null>(null);
  const sending=useRef(false);
  const checkedReturn=useRef<string|null>(null);
  const refresh=useRef<(()=>Promise<void>)|null>(null);

  useEffect(()=>{
    const url=directAuctionViewRequest(roomId);
    if(!url)return;
    let active=true,checking=false,baseline:number|null=null;
    const reload=async()=>{
      if(checking||!active)return;
      checking=true;
      try{
        const r=await fetch(url,{cache:'no-store',credentials:'same-origin',redirect:'error'});
        const data=r.ok?readDirectAuctionView(await r.json(),roomId):null;
        if(!active)return;
        baseline=data?performance.now():null;
        setElapsed(0);
        setLatest(data&&baseline!==null?{view:data,at:baseline}:null);
      }catch{if(active){baseline=null;setLatest(null);}}
      finally{checking=false;}
    };
    refresh.current=reload;
    void reload();
    const poll=setInterval(()=>void reload(),2500);
    const clock=setInterval(()=>{if(baseline!==null)setElapsed(performance.now()-baseline);},200);
    return()=>{active=false;refresh.current=null;clearInterval(poll);clearInterval(clock);};
  },[roomId]);

  const view=latest?.view;
  const roundId=view?.roundId;
  const waitingForCard=view?.state==='preparing'&&view.canBid&&view.cardReady!==true&&view.readyToBid!==true;
  useEffect(()=>{
    if(role!=='viewer'||!roundId||!waitingForCard||checkedReturn.current===roundId)return;
    const url=new URL(window.location.href);
    const result=url.searchParams.get('auctionCard');
    if(result!=='complete'&&result!=='canceled')return;
    checkedReturn.current=roundId;
    url.searchParams.delete('auctionCard');
    window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);
    if(result==='canceled'){
      queueMicrotask(()=>setNotice('Stripe card setup was canceled. Continue to Stripe when you’re ready.'));
      return;
    }
    sending.current=true;
    void (async()=>{
      try{
        const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',redirect:'error',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'verify',roomId,roundId})});
        const data=await r.json();
        setNotice(r.ok&&data.state==='ready'
          ?'Card verified. Confirm your shipping address before bidding.'
          :'We couldn’t confirm card setup. Tap Check card status to try again.');
        await refresh.current?.();
      }catch{
        setNotice('Stripe returned you to this room, but we couldn’t check your card. Tap Check card status.');
      }finally{sending.current=false;}
    })();
  },[role,roomId,roundId,waitingForCard]);

  async function enroll(){
    if(!livePilot||role!=='viewer'||sending.current)return;
    sending.current=true;setBusy(true);setNotice('');
    try{
      const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'enroll',roomId})});
      const data=await r.json();
      setNotice(r.ok&&data?.state==='enrolled'?'You joined. Continue with card and shipping setup.':
        'You could not join yet. Sign in, verify your email, and try again while the host is preparing the auction.');
      await refresh.current?.();
    }catch{setNotice('Could not join. Check your connection and try again.');}
    finally{sending.current=false;setBusy(false);}
  }
  if(!view||view.roomId!==roomId)return null;
  const requiredCount=livePilot?(view.requiredCount??1):2;
  const consent=consentedRound===view.roundId;
  const left=auctionMillisecondsLeft(view,elapsed);
  const time=left===null?null:Math.ceil(left/1000);
  const label=time===null?null:Math.floor(time/60)+':'+String(time%60).padStart(2,'0');
  const activeBuyer=role==='viewer'&&left!==null&&left>0&&view.clock+elapsed>=view.start&&view.canBid&&view.readyToBid&&view.nextCents!==null;

  async function card(action:'setup'|'verify'){
    if(!view||role!=='viewer'||view.state!=='preparing'||!view.canBid||sending.current||
       (action==='setup'&&!consent))return;
    sending.current=true;setBusy(true);setNotice('');
    try{
      const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action,roomId,roundId:view.roundId,
          ...(action==='setup'?{consentVersion:'soldkicks-direct-auction-card-v1'}:{})})});
      const data=await r.json();
      if(r.ok&&action==='setup'&&data.state==='setup'){
        const url=new URL(data.url);
        if(url.origin==='https://checkout.stripe.com'&&!url.username&&!url.password){
          window.location.assign(url.href);return;
        }
      }
      setNotice(r.ok&&data.state==='ready'?'Card setup verified.':r.ok&&data.state==='not_ready'
        ?'Card setup is incomplete. Continue to Stripe, then check card status.'
        :'We could not confirm your card setup yet. Check card status again.');
      await refresh.current?.();
    }catch{setNotice('Card setup could not be checked. Please try again.');}
    finally{sending.current=false;setBusy(false);}
  }

  async function saveShipping(ev:FormEvent<HTMLFormElement>){
    ev.preventDefault();
    if(!view||role!=='viewer'||view.state!=='preparing'||!view.canBid||view.cardReady!==true||sending.current)return;
    const form=ev.currentTarget;
    const data=new FormData(form);
    const field=(key:string)=>String(data.get(key)??'').trim();
    const line2=field('line2');
    const address={name:field('name'),address:{line1:field('line1'),...(line2?{line2}:{}),
      city:field('city'),state:field('state').toUpperCase(),postal_code:field('postal'),country:'US'}};
    sending.current=true;setBusy(true);setNotice('');
    try{
      const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'shipping',roomId,roundId:view.roundId,address})});
      const response=await r.json();
      if(r.ok&&response.state==='saved'){
        form.reset();
        setNotice('Shipping confirmed for this auction.');
        await refresh.current?.();
      }else setNotice('We could not confirm that address. Check the fields and try again.');
    }catch{setNotice('Shipping was not confirmed. Check your connection and try again.');}
    finally{sending.current=false;setBusy(false);}
  }

  async function hostAction(action:'start'|'cancel'){
    if(!view||role!=='host'||view.state!=='preparing'||sending.current)return;
    sending.current=true;setBusy(true);setNotice('');
    try{
      const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action,roomId,roundId:view.roundId})});
      const data=await r.json();
      if(r.ok&&data.state==='awaiting_buyers')setNotice(livePilot?'Wait until a buyer finishes setup before starting.':'Both invited buyers must finish setup before the countdown starts.');
      else if(r.ok&&['open','canceled'].includes(data.state))setNotice(data.state==='open'?'Auction started.':'Auction canceled.');
      else setNotice('The auction could not be updated. Check its current status.');
      await refresh.current?.();
    }catch{setNotice('The action could not be confirmed. Check the current round before retrying.');}
    finally{sending.current=false;setBusy(false);}
  }

  async function bid(ev:FormEvent<HTMLFormElement>){
    ev.preventDefault();
    if(!latest||!activeBuyer||sending.current)return;
    const cents=amount===''?latest.view.nextCents:Math.round(Number(amount)*100);
    const request=makeDirectAuctionBid(latest.view,performance.now()-latest.at,cents,pending.current);
    if(!request){setNotice('Refresh the auction and check the current minimum bid.');return;}
    pending.current=request;
    sending.current=true;setBusy(true);setNotice('');
    try{
      const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'bid',...request})});
      const result=await r.json();
      if(r.ok&&result?.state==='accepted'){
        pending.current=null;setAmount('');setNotice('Bid accepted.');
      }else if(result?.state==='not_a_raise'){
        setNotice('The minimum bid changed. Check the new amount.');
      }else if(['verification_pending','review','pending'].includes(result?.state)){
        setNotice('Your bid is not confirmed yet. Check the current round before retrying.');
      }else{
        setNotice('This bid could not be confirmed. Check the current round and card status.');
      }
      await refresh.current?.();
    }catch{
      setNotice('The response was interrupted. Retry the same amount to check your bid.');
    }finally{sending.current=false;setBusy(false);}
  }

  return <section className="panel min-w-0 space-y-3" aria-label="Live auction round">
    <h2>Live auction</h2>
    {label!==null&&<p>Time remaining <span aria-label="Auction countdown" className="font-semibold tabular-nums">{label}</span></p>}
    {view.state==='preparing'&&<p role="status">The host is preparing this auction. Bidding has not opened.</p>}
    {role==='host'&&view.state==='preparing'&&<div className="flex flex-wrap items-center gap-2">
      {view.readyCount!==undefined&&<p role="status">{view.readyCount} of {requiredCount} required buyers ready</p>}
      <button className="primary min-h-11" type="button" onClick={()=>void hostAction('start')} disabled={busy||(view.readyCount??0)<requiredCount}>Start countdown</button>
      <button className="btn min-h-11" type="button" onClick={()=>void hostAction('cancel')} disabled={busy}>Cancel prepared auction</button>
    </div>}
    {role==='viewer'&&livePilot&&view.state==='preparing'&&!view.canBid&&
      <button type="button" className="primary min-h-11" disabled={busy} onClick={()=>void enroll()}>Join this auction</button>}
    {role==='viewer'&&view.state==='preparing'&&view.canBid&&(view.readyToBid
      ?<p role="status">Ready to bid when the host starts the auction.</p>
      :view.cardReady===true
      ?<form key={view.roundId} onSubmit={saveShipping} className="space-y-2" aria-label="Confirm auction shipping">
        <p>Confirm a U.S. delivery address. It will be shared with the seller only if you win.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label>Full name<input className="block w-full" name="name" autoComplete="shipping name" maxLength={100} required/></label>
          <label>Street address<input className="block w-full" name="line1" autoComplete="shipping address-line1" maxLength={100} required/></label>
          <label>Apartment or suite (optional)<input className="block w-full" name="line2" autoComplete="shipping address-line2" maxLength={100}/></label>
          <label>City<input className="block w-full" name="city" autoComplete="shipping address-level2" maxLength={80} required/></label>
          <label>State (two letters)<input className="block w-full" name="state" autoComplete="shipping address-level1" pattern="[A-Za-z]{2}" maxLength={2} required/></label>
          <label>ZIP code<input className="block w-full" name="postal" autoComplete="shipping postal-code" pattern="[0-9]{5}(-[0-9]{4})?" inputMode="numeric" maxLength={10} required/></label>
        </div>
        <button className="primary min-h-11" type="submit" disabled={busy}>Confirm shipping address</button>
      </form>
      :<div key={view.roundId} className="space-y-2">
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={consent} onChange={e=>setConsentedRound(e.target.checked?view.roundId:null)}/>
          <span>I agree to save my card, to a temporary $10 authorization before bidding, and to pay my final bid if I win. The authorization is released after verification. Losing bids are not charged.</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button className="primary min-h-11" type="button" onClick={()=>void card('setup')} disabled={busy||!consent}>Continue to Stripe</button>
          <button className="btn min-h-11" type="button" onClick={()=>void card('verify')} disabled={busy}>Check card status</button>
        </div>
      </div>)}
    {livePilot&&role==='viewer'&&view.state==='settling'&&<DirectAuctionWinnerAuthentication roomId={roomId} roundId={view.roundId}/>}
    {(left===0||view.state==='settling')&&<p role="status">Bidding is closed. Waiting for the result.</p>}
    {view.state==='paid'&&<div>
      <p role="status">Payment confirmed.</p>
      {showSandboxReceipt&&role==='viewer'&&<a className="button"
        href={'/api/live/direct-auction/receipt?roomId='+encodeURIComponent(roomId)+'&roundId='+encodeURIComponent(view.roundId)}
        referrerPolicy="no-referrer">Open my test receipt (winning buyer only)</a>}
    </div>}
    {view.state==='canceled'&&<p role="status">This auction was canceled.</p>}
    {view.state==='relisted'&&<p role="status">Wait for the next auction round.</p>}
    {view.state==='closed'&&<p role="status">This auction round ended.</p>}
    {role==='viewer'&&view.state==='open'&&view.canBid&&!view.readyToBid&&<p>Finish verifying your auction card before bidding.</p>}
    {activeBuyer&&<form onSubmit={bid} className="flex flex-wrap items-end gap-2">
      <label className="min-w-0">Your bid (USD)
        <input className="block w-full min-w-0" type="number" inputMode="decimal" step="0.01"
          value={amount} placeholder={(view.nextCents! / 100).toFixed(2)} onChange={ev=>setAmount(ev.target.value)}/>
      </label>
      <button className="primary min-h-11" type="submit" disabled={busy}>Place bid ({dollars(view.nextCents!)} minimum)</button>
    </form>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
