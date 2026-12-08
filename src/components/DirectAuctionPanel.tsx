'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {dollars} from '@/lib/market';
import {auctionMillisecondsLeft,directAuctionViewRequest,makeDirectAuctionBid,readDirectAuctionView} from '@/lib/soldkicks-direct-auction-panel-contract.mjs';

type View=NonNullable<ReturnType<typeof readDirectAuctionView>>;
type Intent=NonNullable<ReturnType<typeof makeDirectAuctionBid>>;
const endpoint='/api/live/direct-auction';

export default function DirectAuctionPanel({roomId,role}:{roomId:string;role:'host'|'viewer'}){
  const [latest,setLatest]=useState<{view:View;at:number}|null>(null);
  const [elapsed,setElapsed]=useState(0);
  const [amount,setAmount]=useState('');
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const pending=useRef<Intent|null>(null);
  const sending=useRef(false);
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
  if(!view||view.roomId!==roomId)return null;
  const left=auctionMillisecondsLeft(view,elapsed);
  const time=left===null?null:Math.ceil(left/1000);
  const label=time===null?null:Math.floor(time/60)+':'+String(time%60).padStart(2,'0');
  const activeBuyer=role==='viewer'&&left!==null&&left>0&&view.clock+elapsed>=view.start&&view.canBid&&view.readyToBid&&view.nextCents!==null;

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
        headers:{'Content-Type':'application/json'},body:JSON.stringify(request)});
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
    {(left===0||view.state==='settling')&&<p role="status">Bidding is closed. Waiting for the result.</p>}
    {view.state==='paid'&&<p role="status">Payment confirmed.</p>}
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
