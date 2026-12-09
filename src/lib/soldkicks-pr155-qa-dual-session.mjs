import {randomUUID} from 'node:crypto';
import {multiSellerSandboxStripePlatform,readMultiSellerSandboxGeneratedOrigin} from './soldkicks-multi-seller-auction-sandbox-origin.mjs';
import {multiSellerSandboxWorker} from './soldkicks-multi-seller-auction-sandbox-transport.mjs';
import {buildMultiSellerSandboxBrowser} from './soldkicks-multi-seller-auction-sandbox-browser.mjs';

const rooms=Object.freeze([
  ['6d38f00d-5ad9-40ec-ab26-3c2ed398cd16','19ea7346-52ca-45c4-a575-f898fd04ed5d'],
  ['7bcd2afa-7e7f-42f5-a32e-6a91e2687446','896d353c-2422-4a5e-9f5e-a4e276fc514b'],
]);
export const qaBuyerIds=['a0c5507c-c9ee-41c2-a75a-e9203b673dc6','af95767d-7e30-4074-b15b-e8c9cddefd1a'];
// Test operator orchestration only. Each port is a separate Supabase Auth
// session; buyer and host authority is read back from Auth at every use.
// No request handler is registered here and no tokens are returned.
export async function runQaCompetingBids({env,makeStripe,rpc,sessions,proveOperator,now=Date.now}){
 const origin=readMultiSellerSandboxGeneratedOrigin(env);
 if(!origin||env?.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS!=='rehearsal'||
    Object.entries(env).some(([key,value])=>key.includes('STRIPE')&&/^(?:sk|rk|pk)_live_/.test(value??''))||
    !Array.isArray(sessions)||sessions.length!==4||new Set(sessions).size!==4) return {state:'unavailable'};
 let roundsStarted=0,acceptedBids=0;
 try{
  if(await proveOperator()!==true)return {state:'unavailable'};
  const ids=[...qaBuyerIds,...rooms.map(([,id])=>id)];
  const ports=sessions.map((auth,i)=>buildMultiSellerSandboxBrowser({env,makeStripe,rpc,async viewer(){
    const {data,error}=await auth.getUser(),u=data?.user;
    if(error||u?.id!==ids[i]||!u.email_confirmed_at||u.is_anonymous!==false)return null;
    return {id:u.id,emailVerified:true,isAnonymous:false};
  }}));
  const roomViews=await Promise.all(rooms.map(async ([room],i)=>Promise.all([ports[0].view(room),ports[1].view(room),ports[i+2].view(room)])));
  const valid=roomViews.every(([a,b,h])=>a?.role==='buyer'&&b?.role==='buyer'&&h?.role==='seller'&&
    h.state==='preparing'&&a.state==='preparing'&&b.state==='preparing'&&a.roundId&&a.roundId===h.roundId&&b.roundId===h.roundId&&
    h.readyCount===2&&a.cardReady===true&&b.cardReady===true&&a.shippingReady===true&&b.shippingReady===true);
  if(!valid)return {state:'saved_readiness_missing_or_expired'};
  const post=(port,body)=>port.handle(new Request(origin+'/api/live/direct-auction-sandbox/room',{
    method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)
  })).then(async r=>r.ok?await r.json():null);
  for(let i=0;i<rooms.length;i++){
    const [roomId]=rooms[i], {roundId}=roomViews[i][2];
    const started=await post(ports[i+2],{action:'start',roomId,roundId});
    if(started?.state!=='open')throw Error('start refused');
    roundsStarted++;
    // Alternate the anticipated high bidder across sellers. Only the fixed
    // test minimum/one increment is permitted, not arbitrary payment amounts.
    for(const buyer of (i===0?[0,1]:[1,0])){
      const view=await ports[buyer].view(roomId);
      if(view?.roundId!==roundId||view.state!=='open'||!view.canBid||
         !Number.isFinite(Date.parse(view.endsAt))||Date.parse(view.endsAt)<=now()||
         !Number.isSafeInteger(view.nextCents)||view.nextCents<500||view.nextCents>1000)
        throw Error('Unsafe Sandbox bid snapshot');
      const bid=await post(ports[buyer],{action:'bid',roomId,roundId,bidId:randomUUID(),amountCents:view.nextCents});
      if(bid?.state!=='accepted')throw Error('test bid not accepted');
      acceptedBids++;
    }
  }
  return {state:'test_bids_accepted',roundsStarted,acceptedBids,settlementVerified:false};
 }catch {
  return {state:'sandbox_round_blocked',roundsStarted,acceptedBids,settlementVerified:false};
 }finally {
  await Promise.allSettled(sessions.map(auth=>auth.signOut({scope:'local'})));
 }
}

// Signed terminal settlement is checked from Stripe delivery evidence later;
// this never synthesizes an event or infers payout from a worker's HTTP status.
export async function settleDueQaRounds({env,makeStripe,rpc,proveOperator,readDue,now=Date.now}){
 const origin=readMultiSellerSandboxGeneratedOrigin(env);
 const bearer=env?.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_WORKER_SECRET;
 if(!origin||typeof bearer!=='string'||bearer.length<32||
    Object.entries(env).some(([key,value])=>key.includes('STRIPE')&&/^(?:sk|rk|pk)_live_/.test(value??'')))
    return {state:'unavailable',settlementVerified:false};
 const due=await readDue({origin,platform:multiSellerSandboxStripePlatform});
 if(!Array.isArray(due)||due.length!==2||new Set(due.map(x=>x.roundId)).size!==2||
    rooms.some(([room,host])=>!due.some(x=>x.roomId===room&&x.sellerId===host&&
      /^[a-f0-9-]{36}$/.test(x.roundId??'')&&Number.isFinite(Date.parse(x.closesAt))&&Date.parse(x.closesAt)<=now())))
   return {state:'awaiting_due_rounds',settlementVerified:false};
 if(await proveOperator()!==true)return {state:'unavailable',settlementVerified:false};
 const responses=[];
 for(const x of due){
   const r=await multiSellerSandboxWorker(new Request(origin+'/api/internal/auction-multi-seller-sandbox-worker',{
    method:'POST',headers:{authorization:'Bearer '+bearer,'content-type':'application/json'},
    body:JSON.stringify({roomId:x.roomId,roundId:x.roundId})
   }),{env,makeStripe,rpc});
   responses.push(r.status);
 }
 return {state:'sandbox_worker_checked',workerStatuses:responses,settlementVerified:false};
}
