'use client';
import {useEffect,useRef,useState} from 'react';
import {readSandboxWinnerChallenge,sandboxWinnerAuthenticationEndpoint} from '@/lib/soldkicks-sandbox-winner-ui.mjs';
import {multiSellerLiveWinnerEndpoint,readMultiSellerWinnerChallenge} from '@/lib/soldkicks-multi-seller-live-panel-contract.mjs';

type StripeClient={handleNextAction(options:{clientSecret:string}):Promise<{error?:unknown}>};
type StripeFactory=(key:string,options:{stripeAccount:string})=>StripeClient|null;
const sdkUrl='https://js.stripe.com/v3/';
const productionEndpoint='/api/live/direct-auction/winner-auth';
const stripeFactory=()=>(window as Window & {Stripe?:StripeFactory}).Stripe;
let sdk:Promise<StripeFactory>|undefined;
function loadStripe(){
 const loaded=stripeFactory();if(loaded)return Promise.resolve(loaded);
 if(!sdk)sdk=new Promise<StripeFactory>((resolve,reject)=>{
  const script=document.createElement('script');
  const timer=setTimeout(()=>{script.remove();reject(new Error('Stripe unavailable'));},15000);
  script.src=sdkUrl;script.async=true;
  script.onload=()=>{clearTimeout(timer);const factory=stripeFactory();if(factory)resolve(factory);else reject(new Error('Stripe unavailable'));};
  script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error('Stripe unavailable'));};
  document.head.append(script);
 }).catch((error:unknown)=>{sdk=undefined;throw error;});
 return sdk;
}

type Scope={roomId:string;roundId:string;sandbox?:boolean;multiSeller?:boolean};
export default function DirectAuctionWinnerAuthentication(scope:Scope){
 return <PaymentChallenge key={scope.roomId+':'+scope.roundId+':'+(scope.sandbox?'test':scope.multiSeller?'multi':'live')} {...scope}/>;
}
function PaymentChallenge({roomId,roundId,sandbox=false,multiSeller=false}:Scope){
 const endpoint=sandbox?sandboxWinnerAuthenticationEndpoint:multiSeller?multiSellerLiveWinnerEndpoint:productionEndpoint;
 const inFlight=useRef(false),challenge=useRef<AbortController|null>(null);
 useEffect(()=>()=>{challenge.current?.abort();},[]);
 const [available,setAvailable]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{
  const abort=new AbortController();
  let polls=0,timer:ReturnType<typeof setTimeout>|undefined;
  async function check(){
   try{
    const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',
     headers:{'Content-Type':'application/json'},body:JSON.stringify({roomId,roundId,action:'status'}),signal:abort.signal});
    const data=await r.json();
    if(abort.signal.aborted)return;
    if(r.ok&&data?.state==='authentication_required'&&(!sandbox||Object.keys(data).join(',')==='state')){setAvailable(true);return;}
    if(r.ok&&data.state==='awaiting_confirmation'){
     setMessage('Waiting for Stripe to confirm your winning payment.');return;
    }
    if(r.status===409&&data.state==='payment_review'){
     setMessage('Your winning payment needs review. Don’t submit a separate payment.');return;
    }
    if(r.status===400)return;
   }catch{if(abort.signal.aborted)return;}
   if(++polls<(sandbox?60:8))timer=setTimeout(check,3500);
  }
  void check();
  return ()=>{abort.abort();if(timer)clearTimeout(timer);};
 },[roomId,roundId,endpoint,sandbox]);
 if(!available)return message?<p role="status">{message}</p>:null;
 async function confirm(){
  if(inFlight.current)return;
  if(!available)return;
  inFlight.current=true;const abort=new AbortController();challenge.current=abort;
  setBusy(true);setMessage(sandbox?'Opening Stripe Sandbox verification…':'Opening secure bank verification…');
  try{
   // Load Stripe.js only after the winner expressly chooses to authenticate.
   const factory=await loadStripe();
   if(abort.signal.aborted)return;
   const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({roomId,roundId,action:'start'}),signal:abort.signal});
   const data=await r.json();
   if(abort.signal.aborted)return;
   if(r.ok&&data.state==='awaiting_confirmation'){
    setMessage('Waiting for Stripe to confirm your winning payment.');setAvailable(false);return;
   }
   const material=sandbox?readSandboxWinnerChallenge(data):multiSeller?readMultiSellerWinnerChallenge(data):data;
   if(!r.ok||data?.state!=='authentication_required'||!material?.clientSecret||!material.publishableKey||!material.stripeAccount)
    throw Error('Verification unavailable');
   const stripe=factory(material.publishableKey,{stripeAccount:material.stripeAccount});
   if(!stripe)throw Error('Verification unavailable');
   const result=await stripe.handleNextAction({clientSecret:material.clientSecret});
   if(abort.signal.aborted)return;
   if(result.error)throw Error('Verification incomplete');
   // Stripe.js does not authorize shipping or determine the app order state.
   // Only the signed provider event may do that.
   setMessage('Waiting for Stripe to confirm your winning payment.');setAvailable(false);
  }catch{if(!abort.signal.aborted)setMessage('Bank verification did not finish. Try again only for this auction. No new payment will be started.');}
  finally{inFlight.current=false;if(!abort.signal.aborted)setBusy(false);}
 }
 return <div className="rounded-xl border border-amber-500/40 p-3">
  <p>{sandbox?'Stripe Sandbox needs to verify the test card saved for your winning bid.':'Your bank needs to verify the card already saved for your winning bid.'}</p>
  <button type="button" disabled={busy} onClick={()=>{void confirm();}} className="mt-2 rounded-lg bg-orange-500 px-3 py-2 font-semibold text-black">
   {sandbox?'Verify test winner payment':'Verify winner payment'}
  </button>
  {message&&<p role="status" className="mt-2 text-sm">{message}</p>}
 </div>;
}
