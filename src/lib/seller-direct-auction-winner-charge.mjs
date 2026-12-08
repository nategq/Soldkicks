import {finalizeSandboxAuctionOrder,parseWinnerAuctionShipping} from './seller-direct-auction-winner-orders.mjs';
import {directSandboxStripeScope,sellerDirectApplicationFee} from './seller-direct-sandbox.mjs';

const version='winner-charge-v1';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const pi=/^pi_[A-Za-z0-9_]{4,120}$/;
const sessionId=/^cs_test_[A-Za-z0-9_]{4,120}$/;
const stripeId=x=>typeof x==='string'?x:x?.id;
const pending={state:'reconcile',award:false};
const setupErrors={
  buyer_profile:'Could not open Stripe: the test buyer record could not be prepared.',
  stripe_customer:'Could not open Stripe: Stripe could not create or reuse the test buyer.',
  stripe_checkout:'Could not open Stripe: Stripe could not create a test Checkout session.',
  stripe_destination:'Could not open Stripe: Stripe did not return a valid test Checkout page.',
  save_checkout:'Stripe opened a test session, but SoldKicks could not save it. No card was saved. Try again from this room.',
  save_shipping:'Could not save the test shipping address. No card was saved. Try again from this room.',
};
const setupFailure=stage=>Object.assign(new Error('Sandbox card setup failed'),{setupStage:stage});
function setupErrorResponse(error,stage){
  // Never log raw Stripe errors (they can contain request data/secrets).
  const reason=error?.statusCode===403||error?.type==='StripePermissionError'?'permission':
    error?.statusCode===401||error?.type==='StripeAuthenticationError'?'authentication':'unavailable';
  const step=error?.setupStage??stage;
  console.warn('[soldkicks-auction-qa] '+step+' '+reason);
  const description=reason==='permission'&&['stripe_customer','stripe_checkout'].includes(step)
    ?' Stripe denied this Sandbox action. Contact SoldKicks support.'
    :'';
  return result({code:step,error:(setupErrors[step]??'Could not open Stripe test-card setup. Try again from this room.')+description},503);
}
const metadata=c=>({sk_scope:version,sk_auction:c.roundId,sk_bid:c.bidId,sk_claim:c.claimKey,sk_consent:c.consentId});
const ordersOn=env=>env.SOLDKICKS_WINNER_QA_ORDERS==='enabled';
export const winnerRehearsalEntry=env=>winnerAuctionPreview(env)&&ordersOn(env)&&
  env.SOLDKICKS_WINNER_QA_ENTRY==='enabled';
const rehearsalRoster=env=>[...new Set((env.SOLDKICKS_WINNER_QA_BUYERS??'').split(',').map(id=>id.trim()).filter(id=>uuid.test(id)))];
const rehearsalBuyer=(env,id)=>winnerRehearsalEntry(env)&&rehearsalRoster(env).length===2&&rehearsalRoster(env).includes(id);
const scoped=env=>({stripeAccount:env.SOLDKICKS_CONNECT_SANDBOX_SELLER});
const result=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export const winnerAuctionPreview=env=>directSandboxStripeScope(env)&&env.VERCEL_GIT_COMMIT_REF==='soldkicks-auction-winner-charge'&&
  env.LIVE_AUCTION_AUTOPAY_ENABLED!=='true'&&env.SOLDKICKS_SINGLE_WINNER_SANDBOX==='enabled'&&
  /^whsec_[A-Za-z0-9]{16,}$/.test(env.SOLDKICKS_SINGLE_WINNER_WEBHOOK_SECRET??'')&&
  env.SOLDKICKS_SINGLE_WINNER_WEBHOOK_SECRET!==env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET&&
  env.SOLDKICKS_SINGLE_WINNER_WEBHOOK_SECRET!==env.SOLDKICKS_DIRECT_AUCTION_SANDBOX_WEBHOOK_SECRET;

export async function startLiveCardSetup({env,rpc,orderRpc,stripe,origin,roomId,shipping,saveSetup,onStage}){
  const saved=await rpc('consent');
  if(!saved)return null;
  const consent=crypto.randomUUID();
  const meta={sk_scope:version,sk_consent:consent};
  onStage?.('stripe_checkout');
  const session=await stripe.checkout.sessions.create({
    // Supported by the Stripe API version used by this Preview; payment_method_types is rejected.
    mode:'setup',customer:saved.customerId,currency:'usd',allowed_payment_method_types:['card'],
    metadata:meta,setup_intent_data:{metadata:meta},
    success_url:origin+(roomId?'/live/'+roomId+'?auctionCard=complete':'/profile?view=settings&auctionCard=complete'),
    cancel_url:origin+(roomId?'/live/'+roomId+'?auctionCard=canceled':'/profile?view=settings'),
  },{...scoped(env),idempotencyKey:'sk-one-setup-'+consent});
  let target;
  try {target=new URL(session.url);}catch{}
  if(session.livemode!==false||!sessionId.test(session.id??'')||target?.origin!=='https://checkout.stripe.com'||
     target.username||target.password)throw setupFailure('stripe_destination');
  const setup={sessionId:session.id,consentId:consent,version};
  onStage?.('save_checkout');
  const ok=await (saveSetup?saveSetup(setup):rpc('save_setup',setup));
  if(ok!==true){if(onStage)throw setupFailure('save_checkout');return null;}
  if(ordersOn(env)){
    onStage?.('save_shipping');
    if(await orderRpc('shipping',{consentId:consent,shipping})!==true){if(onStage)throw setupFailure('save_shipping');return null;}
  }
  return target.href;
}

export async function authorizedBidCard({env,rpc,stripe}){
  const saved=await rpc('consent');
  if(saved?.version!==version||!sessionId.test(saved.sessionId??'')||!uuid.test(saved.consentId??''))return null;
  const s=await stripe.checkout.sessions.retrieve(saved.sessionId,{expand:['setup_intent.payment_method']},scoped(env));
  const setup=s.setup_intent, card=setup?.payment_method;
  if(s.id!==saved.sessionId||s.mode!=='setup'||s.status!=='complete'||s.livemode!==false||
      stripeId(s.customer)!==saved.customerId||s.metadata?.sk_scope!==version||s.metadata?.sk_consent!==saved.consentId||
      setup?.livemode!==false||setup.status!=='succeeded'||setup.usage!=='off_session'||
      stripeId(setup.customer)!==saved.customerId||setup.metadata?.sk_consent!==saved.consentId||
      card?.type!=='card'||stripeId(card.customer)!==saved.customerId)return null;
  return {consentId:saved.consentId,sessionId:saved.sessionId,customerId:saved.customerId,paymentMethodId:card.id};
}

async function checkRoundCard({roundId,amountCents,card,env,rpc,stripe}){
  const details={roundId,amountCents,...card};
  const check=await rpc('check',details);
  if(!check)return 'not_accepted';
  if(check.state==='passed'||check.state==='failed')return check.state;
  const intents=stripe.paymentIntents,opts=scoped(env);
  const tag={sk_scope:'winner-card-check-v1',sk_round:roundId,sk_check:check.checkId};
  const matches=p=>pi.test(p?.id??'')&&(!check.intentId||p.id===check.intentId)&&
    p.livemode===false&&p.amount===1000&&p.currency==='usd'&&p.capture_method==='manual'&&
    p.amount_received===0&&stripeId(p.customer)===card.customerId&&p.application_fee_amount==null&&
    p.transfer_data==null&&p.on_behalf_of==null&&p.transfer_group==null&&
    Object.entries(tag).every(([k,v])=>p.metadata?.[k]===v);
  let p;
  if(!check.intentId){
    p=await intents.create({amount:1000,currency:'usd',customer:card.customerId,capture_method:'manual',
      automatic_payment_methods:{enabled:true,allow_redirects:'never'},metadata:tag},
      {...opts,idempotencyKey:'sk-ten-create-'+check.checkId});
    if(!matches(p)||!['requires_payment_method','requires_confirmation'].includes(p.status)||
        p.amount_capturable!==0)return 'reconcile';
    if(await rpc('check_bind',{...details,intentId:p.id})!==true)return 'reconcile';
    check.intentId=p.id;
  }else p=await intents.retrieve(check.intentId,{},opts);
  if(!matches(p))return 'reconcile';
  if((p.status==='requires_payment_method'&&!p.last_payment_error)||p.status==='requires_confirmation'){
    try{p=await intents.confirm(check.intentId,{payment_method:card.paymentMethodId,off_session:true},
      {...opts,idempotencyKey:'sk-ten-confirm-'+check.checkId});}
    catch(e){
      if(e?.type!=='StripeCardError')return 'reconcile';
      p=await intents.retrieve(check.intentId,{},opts);
    }
  }
  if(!matches(p))return 'reconcile';
  const payload={...details,intentId:check.intentId};
  if(p.status==='requires_capture'){
    if(p.amount_capturable!==1000||stripeId(p.payment_method)!==card.paymentMethodId||
        await rpc('check_approve',payload)!==true)return 'reconcile';
  }else if(p.status!=='canceled'&&(p.amount_capturable!==0||
      !(p.status==='requires_action'||(p.status==='requires_payment_method'&&p.last_payment_error))))return 'reconcile';
  if(p.status!=='canceled'){
    try{p=await intents.cancel(check.intentId,{}, {...opts,idempotencyKey:'sk-ten-cancel-'+check.checkId});}
    catch{p=await intents.retrieve(check.intentId,{},opts);}
  }
  if(!matches(p)||p.status!=='canceled'||p.amount_capturable!==0)return 'reconcile';
  return await rpc('check_finish',payload)??'reconcile';
}

export async function placeFundedLiveBid({roundId,bidId,amountCents,...deps}){
  const card=await authorizedBidCard(deps);
  if(!card)return {state:'card_setup_required'};
  if(ordersOn(deps.env)&&await deps.orderRpc('bid_shipping',{consentId:card.consentId})!==true)
    return {state:'shipping_required'};
  const state=await checkRoundCard({roundId,amountCents,card,...deps});
  if(state!=='passed')return {state:state==='failed'?'card_check_declined':state};
  return await deps.rpc('bid',{roundId,bidId,amountCents,...card})??{state:'not_accepted'};
}

function matches(c,p,env){
  return c?.sellerAccountId===env.SOLDKICKS_CONNECT_SANDBOX_SELLER&&pi.test(p?.id??'')&&
    (!c.intentId||c.intentId===p.id)&&p.livemode===false&&p.amount===c.amountCents&&p.currency==='usd'&&
    p.capture_method==='automatic'&&stripeId(p.customer)===c.customerId&&
    p.application_fee_amount===sellerDirectApplicationFee(c.amountCents)&&p.transfer_data==null&&
    p.on_behalf_of==null&&p.transfer_group==null&&Object.entries(metadata(c)).every(([k,v])=>p.metadata?.[k]===v);
}

function eligible(a,c){
  return a?.id===c.sellerAccountId&&a.country==='US'&&a.charges_enabled===true&&a.payouts_enabled===true&&
    a.capabilities?.card_payments==='active'&&a.controller?.fees?.payer==='account'&&a.controller?.losses?.payments==='stripe'&&
    a.controller?.requirement_collection==='stripe'&&a.controller?.stripe_dashboard?.type==='full';
}

async function settle(rpc,c,outcome){
  const saved=await rpc('settle',{roundId:c.roundId,bidId:c.bidId,claimKey:c.claimKey,intentId:c.intentId,outcome});
  return saved?{...saved,award:saved.state==='paid'}:pending;
}

async function releaseUnfinishedChecks({roundId,env,rpc,stripe}){
  const checks=await rpc('cleanup_list',{roundId});
  if(!Array.isArray(checks))return null;
  let released=0;
  const scope=scoped(env), intents=stripe.paymentIntents;
  for(const c of checks){
    const matches=p=>p?.id===c.intentId&&p.livemode===false&&p.amount===1000&&p.currency==='usd'&&
      p.capture_method==='manual'&&p.amount_received===0&&stripeId(p.customer)===c.customerId&&
      p.application_fee_amount==null&&p.transfer_data==null&&p.on_behalf_of==null&&p.transfer_group==null&&
      p.metadata?.sk_scope==='winner-card-check-v1'&&p.metadata.sk_round===roundId&&p.metadata.sk_check===c.checkId;
    try{
      let p=await intents.retrieve(c.intentId,{},scope);
      if(!matches(p))continue;
      if(p.status!=='canceled')p=await intents.cancel(c.intentId,{}, {...scope,idempotencyKey:'sk-ten-cancel-'+c.checkId});
      if(matches(p)&&p.status==='canceled'&&p.amount_capturable===0&&
          await rpc('cleanup_done',{roundId,checkId:c.checkId,intentId:c.intentId})===true)released++;
    }catch{/* Remains available for the next cleanup attempt. */}
  }
  return {released,checked:checks.length};
}

export async function processLiveWinner({roundId,env,rpc,stripe}){
  const c=await rpc('claim',{roundId});
  if(!c||!uuid.test(c.claimKey??'')||c.sellerAccountId!==env.SOLDKICKS_CONNECT_SANDBOX_SELLER)return pending;
  if(!eligible(await stripe.accounts.retrieve(c.sellerAccountId),c))return pending;
  const opts=scoped(env);
  const intents=stripe.paymentIntents;
  let p;
  if(!c.intentId){
    // A retry may create an abandoned unconfirmed intent after Stripe's key
    // retention window. It can never be confirmed unless the DB binds it first.
    p=await intents.create({amount:c.amountCents,currency:'usd',customer:c.customerId,capture_method:'automatic',
      automatic_payment_methods:{enabled:true,allow_redirects:'never'},
      application_fee_amount:sellerDirectApplicationFee(c.amountCents),metadata:metadata(c)},
      {...opts,idempotencyKey:'sk-one-create-'+c.claimKey});
    if(!matches(c,p,env)||!['requires_payment_method','requires_confirmation'].includes(p.status)||
        p.amount_received!==0||p.amount_capturable!==0)return pending;
    if(await rpc('bind',{roundId,bidId:c.bidId,claimKey:c.claimKey,intentId:p.id})!==true)return pending;
    c.intentId=p.id;
  }else p=await intents.retrieve(c.intentId,{},opts);
  if(!matches(c,p,env))return pending;
  if((p.status==='requires_payment_method'&&!p.last_payment_error)||p.status==='requires_confirmation'){
    try {
      p=await intents.confirm(c.intentId,{payment_method:c.paymentMethodId,off_session:true},
        {...opts,idempotencyKey:'sk-one-confirm-'+c.claimKey});
    }catch(e){
      if(e?.type!=='StripeCardError')return pending;
      p=await intents.retrieve(c.intentId,{},opts);
    }
  }
  if(!matches(c,p,env)||p.amount_received!==0||p.amount_capturable!==0)return pending;
  if(p.status==='requires_action'||(p.status==='requires_payment_method'&&p.last_payment_error)){
    // Cancel before relisting: the buyer must not be able to complete the old
    // charge after another auction starts. An uncertain cancel stays fenced.
    try {p=await intents.cancel(c.intentId,{}, {...opts,idempotencyKey:'sk-one-cancel-'+c.claimKey});}
    catch {p=await intents.retrieve(c.intentId,{},opts);}
  }
  return matches(c,p,env)&&p.status==='canceled'&&p.amount_received===0&&p.amount_capturable===0
    ?settle(rpc,c,'failed'):pending;
}

function kit({env,Stripe,client},actorId){
  const stripe=new Stripe(env.SOLDKICKS_CONNECT_SANDBOX_KEY,{timeout:7000,maxNetworkRetries:0});
  const query=async(name,op,extra={})=>{
    const {error,data}=await client().rpc(name,{op,arg:{...extra,
      sellerAccountId:env.SOLDKICKS_CONNECT_SANDBOX_SELLER,actorId}});
    if(error)throw Error('Sandbox auction unavailable');
    return data;
  };
  return {env,stripe,rpc:(op,extra)=>query('soldkicks_winner_charge_qa',op,extra),
    orderRpc:(op,extra)=>query('soldkicks_winner_order_qa',op,extra),
    roomRpc:(op,extra)=>query('soldkicks_winner_room_qa',op,extra),
    entryRpc:(op,extra)=>query('soldkicks_rehearsal_entry_qa',op,extra)};
}

async function body(req,max){
  const reader=req.body?.getReader();
  if(!reader)throw Error('Missing body');
  const decoder=new TextDecoder('utf-8',{fatal:true});let size=0,text='';
  for(;;){const {done,value}=await reader.read();if(done)break;
    size+=value.length;if(size>max){await reader.cancel();throw Error('Oversize body');}
    text+=decoder.decode(value,{stream:true});
  }
  return text+decoder.decode();
}

export async function handleWinnerAuction(request,deps){
  if(!winnerAuctionPreview(deps.env))return result({error:'Unavailable'},404);
  const origin='https://'+deps.env.VERCEL_URL;
  if(!/^https:\/\/soldkicks-[a-z0-9-]+\.vercel\.app$/.test(origin)||new URL(request.url).origin!==origin||
      request.headers.get('origin')!==origin)return result({error:'Wrong preview origin'},403);
  const actor=await deps.loadViewer();
  if(!actor?.email_confirmed_at||!uuid.test(actor.id??''))return result({error:'Sign in to the Sandbox'},401);
  let req;
  try {req=JSON.parse(await body(request,4096));}catch{return result({error:'Invalid request'},400);}
  const orderFlow=ordersOn(deps.env);
  const shapes={setup:orderFlow?'consent,roomId,shipping,type':(req?.roomId===undefined?'consent,type':'consent,roomId,type'),
    bid:orderFlow?'amountCents,bidId,roomId,roundId,type':'amountCents,bidId,roundId,type',
    'prepare-room':'listingId,openingBidCents,roomId,type','start-room':'roomId,type',winner:'roundId,type',cancel:orderFlow?'roomId,roundId,type':'roundId,type',cleanup:'roundId,type',room_tick:'roomId,roundId,type'};
  if(!Object.hasOwn(shapes,req?.type)||Object.keys(req).sort().join(',')!==shapes[req.type]||
      (!['prepare-room','start-room','setup'].includes(req.type)&&!uuid.test(req.roundId??''))||
      (req.type==='room_tick'&&!uuid.test(req.roomId??'')))return result({error:'Invalid request'},400);
  const api=kit(deps,actor.id);
  let setupStage='buyer_profile';
  try{
    if(req.type==='prepare-room'||req.type==='start-room'){
      if(!winnerRehearsalEntry(deps.env))return result({error:'Unavailable'},404);
      const buyerIds=rehearsalRoster(deps.env);
      if(buyerIds.includes(actor.id))return result({error:'Only the Sandbox host can start this auction.'},403);
      if(buyerIds.length!==2)return result({error:'The two existing test buyers must be configured.'},409);
      if(!uuid.test(req.roomId??'')||(req.type==='prepare-room'&&(!uuid.test(req.listingId??'')||
          !Number.isInteger(req.openingBidCents)||req.openingBidCents<500||req.openingBidCents>1000000)))
        return result({error:'Select a queued sneaker and enter an opening bid between $5 and $10,000.'},400);
      const stripeAccount=deps.env.SOLDKICKS_CONNECT_SANDBOX_SELLER;
      const seller=await api.stripe.accounts.retrieve(stripeAccount);
      if(!eligible(seller,{sellerAccountId:stripeAccount})||seller.metadata?.profile_id!==actor.id)
        return result({error:'Sandbox seller does not own this account'},403);
      const opening=req.type==='prepare-room';
      const outline=await api.entryRpc(opening?'prepare':'start_prepared',
        {roomId:req.roomId,listingId:req.listingId,openingBidCents:req.openingBidCents,buyerIds});
      return outline?.roundId?result(outline):result({error:opening
        ?'Select an eligible queued sneaker in your live room. Only one auction can be prepared at a time.'
        :'Both test buyers must be ready before you start the countdown.'},409);
    }
    const enrolledForRehearsal=rehearsalBuyer(deps.env,actor.id);
    let mappedRoom;
    if(orderFlow){
      if(req.type==='winner'||req.type==='cleanup')return result({error:'Use the signed mapped-room settlement'},403);
      if(!uuid.test(req.roomId??''))return result({error:'Invalid Sandbox room'},400);
      const room=await api.roomRpc(enrolledForRehearsal?'room_rehearsal':'room',{roomId:req.roomId});
      mappedRoom=room;
      if(!room?.active||(req.roundId&&req.roundId!==room.roundId)||
          (req.type==='cancel'&&!room.seller)||
          await api.orderRpc('fixture',{roundId:room.roundId})!==true)
        return result({error:'Auction fixture is unavailable'},409);
    }
    if(req.type==='room_tick'){
      const room=await api.roomRpc('room',{roomId:req.roomId});
      if(!room?.active)return result({error:'No eligible auction in this room'},404);
      // A late tick from the previous round cannot settle a replacement
      // round. The database snapshot and claim, not the device, own time.
      if(req.roundId!==room.roundId)return result({state:'stale_round'},409);
      const serverNow=Date.parse(room.serverNow), ends=Date.parse(room.endsAt);
      if(!Number.isFinite(serverNow)||!Number.isFinite(ends)||ends>serverNow||
          !['open','charging'].includes(room.state))return result({state:room.state});
      // Resolve the settlement actor from the server-owned room mapping. SQL
      // independently locks the round and rechecks the deadline/exact winner.
      const sellerApi=kit(deps,room.sellerId);
      const out=await processLiveWinner({...sellerApi,roundId:room.roundId});
      await releaseUnfinishedChecks({...sellerApi,roundId:room.roundId}).catch(()=>null);
      return result(out,out.state==='reconcile'?202:200);
    }
    if(req.type==='setup'){
      if(mappedRoom?.state==='preparing'&&(!enrolledForRehearsal||mappedRoom.seller))
        return result({error:'Only the invited test buyers can set up a card in this room.'},403);
      if(enrolledForRehearsal&&(!mappedRoom||!['preparing','open'].includes(mappedRoom.state)||
           (mappedRoom.state==='open'&&Date.parse(mappedRoom.endsAt)<=Date.now())))
        return result({error:'Card setup is not available for this round.'},409);
      if(enrolledForRehearsal&&await api.entryRpc('buyer_ready',{roomId:req.roomId})===true)
        return result({error:'Your test card is already ready. Return to the room.'},409);
      if(req.consent!==version||(req.roomId!==undefined&&!uuid.test(req.roomId??'')))return result({error:'Consent is required before saving a card'},400);
      const shipping=orderFlow?parseWinnerAuctionShipping(req.shipping):null;
      if(orderFlow&&!shipping)return result({state:'shipping_required',error:'Check the test shipping details: recipient, street, city, two-letter state, and a five-digit ZIP code.'},400);
      if(enrolledForRehearsal&&!await api.rpc('consent')){
        setupStage='stripe_customer';
        const customer=await api.stripe.customers.create({metadata:{sk_scope:'winner-rehearsal-v1',sk_profile:actor.id}},
          {...scoped(deps.env),idempotencyKey:'sk-winner-qa-buyer-'+actor.id});
        if(customer.livemode!==false||!/^cus_[A-Za-z0-9]{4,120}$/.test(customer.id??'')||
           await api.entryRpc('enroll',{roomId:req.roomId,customerId:customer.id})!==true)
          return result({error:'Sandbox test card setup unavailable'},409);
      }
      const saveSetup=mappedRoom?.state==='preparing'
        ?data=>api.entryRpc('save_prepared_setup',{...data,roomId:req.roomId,roundId:mappedRoom.roundId}):undefined;
      const url=await startLiveCardSetup({...api,origin,roomId:req.roomId,shipping,saveSetup,onStage:step=>{setupStage=step;}});
      return url?result({url}):result({error:'Stripe did not open for this buyer. Check your details and try again.'},409);
    }
    if(req.type==='bid'){
      if(mappedRoom?.state==='preparing')return result({error:'The countdown has not started.'},409);
      if(!uuid.test(req.bidId??'')||!Number.isInteger(req.amountCents)||req.amountCents<50||req.amountCents>1000000)
        return result({error:'Invalid bid'},400);
      const out=await placeFundedLiveBid({...api,roundId:req.roundId,bidId:req.bidId,amountCents:req.amountCents});
      return result(out,out.state==='accepted'?200:out.state==='reconcile'?202:out.state==='card_check_declined'?402:409);
    }
    if(req.type==='cancel'){
      if(mappedRoom?.state==='preparing'){
        const canceled=winnerRehearsalEntry(deps.env)&&
          await api.entryRpc('cancel_prepared',{roomId:req.roomId,roundId:req.roundId});
        return canceled?result({state:'canceled'}):result({error:'This preparation could not be canceled.'},409);
      }
      const out=await api.rpc('cancel',{roundId:req.roundId});
      if(out)await releaseUnfinishedChecks({...api,roundId:req.roundId}).catch(()=>null);
      return out?result(out):result({error:'Cannot cancel'},409);
    }
    if(req.type==='cleanup'){
      const out=await releaseUnfinishedChecks({...api,roundId:req.roundId});
      return out?result(out):result({error:'Cannot clean up'},409);
    }
    const out=await processLiveWinner({...api,roundId:req.roundId});
    await releaseUnfinishedChecks({...api,roundId:req.roundId}).catch(()=>null);
    return result(out,out.state==='reconcile'?202:200);
  }catch(error){
    if(req.type==='setup')return setupErrorResponse(error,setupStage);
    if(req.type==='prepare-room'||req.type==='start-room')return result({error:'The Sandbox auction is temporarily unavailable. Try again.'},503);
    return result(pending,503);
  }
}

export async function handleWinnerAuctionRoom(request,deps){
  if(!winnerAuctionPreview(deps.env))return result({error:'Unavailable'},404);
  const url=new URL(request.url);
  if(url.origin!=='https://'+deps.env.VERCEL_URL||!uuid.test(url.searchParams.get('roomId')??''))
    return result({error:'Wrong preview room'},400);
  const actor=await deps.loadViewer();
  if(!actor?.email_confirmed_at||!uuid.test(actor.id??''))return result({error:'Sign in to the Sandbox'},401);
  const roomId=url.searchParams.get('roomId');
  const verify=url.searchParams.get('verifyCard')==='1'&&
    !['cross-site','same-site'].includes(request.headers.get('sec-fetch-site'));
  const buyer=rehearsalBuyer(deps.env,actor.id);
  try{
    const api=kit(deps,actor.id);
    const room=await api.roomRpc(buyer?'room_rehearsal':'room',{roomId});
    if(!room)return result({error:'Auction unavailable'},404);
    const status={};
    if(winnerRehearsalEntry(deps.env)&&room.active){
      if(room.seller){
        const buyerIds=rehearsalRoster(deps.env);
        status.requiredCount=2;
        status.readyCount=buyerIds.length===2?Number(await api.entryRpc('ready_count',{roomId,buyerIds})??0):0;
      } else if(buyer){
        status.readyToBid=await api.entryRpc('buyer_ready',{roomId})===true;
        if(!status.readyToBid&&verify&&(room.state==='preparing'||
            (room.state==='open'&&Date.parse(room.endsAt)>Date.now()))){
          const card=await authorizedBidCard(api);
          if(card&&await api.orderRpc('bid_shipping',{consentId:card.consentId})===true)
            status.readyToBid=await api.entryRpc('mark_ready',{roomId,consentId:card.consentId})===true;
        }
      }
    }
    // Never return the settlement actor or provider identifiers to a viewer.
    return result({roomId:room.roomId,listingId:room.listingId,roundId:room.roundId,seller:room.seller,
      serverNow:room.serverNow,startsAt:room.state==='preparing'?null:room.startsAt,
      endsAt:room.state==='preparing'?null:room.endsAt,state:room.state,
      topCents:room.topCents,nextCents:room.nextCents,active:room.active,restarted:room.restarted,...status});
  }catch{return result({error:verify?'Stripe could not confirm your test card. Try Check card status again.':'Auction unavailable'},503);}
}

export async function handleWinnerAuctionCron(deps){
  if(!winnerAuctionPreview(deps.env))return result({error:'Unavailable'},404);
  const due=await kit(deps).roomRpc('due',{});
  if(!Array.isArray(due))return result({error:'Auction unavailable'},503);
  const outcomes=await Promise.allSettled(due.slice(0,10).map(async row=>{
    const sellerApi=kit(deps,row.sellerId);
    if(ordersOn(deps.env)&&await sellerApi.orderRpc('fixture',{roundId:row.roundId})!==true)return;
    await processLiveWinner({...sellerApi,roundId:row.roundId});
    await releaseUnfinishedChecks({...sellerApi,roundId:row.roundId}).catch(()=>null);
  }));
  return result({checked:outcomes.length,retries:outcomes.filter(x=>x.status==='rejected').length});
}

export async function handleWinnerAuctionWebhook(request,deps){
  if(!winnerAuctionPreview(deps.env))return result({error:'Unavailable'},404);
  const api=kit(deps);
  let event;
  const sig=request.headers.get('stripe-signature');
  if(!sig||sig.length>8192)return result({error:'Invalid signature'},400);
  try {event=api.stripe.webhooks.constructEvent(await body(request,256*1024),sig,deps.env.SOLDKICKS_SINGLE_WINNER_WEBHOOK_SECRET);}
  catch{return result({error:'Invalid signature'},400);}
  if(event.livemode!==false||event.account!==deps.env.SOLDKICKS_CONNECT_SANDBOX_SELLER)
    return result({error:'Wrong account or mode'},400);
  const o=event.data?.object;
  if(!['payment_intent.succeeded','payment_intent.canceled'].includes(event.type)||o?.metadata?.sk_scope!==version)
    return result({received:true});
  const roundId=o.metadata.sk_auction,bidId=o.metadata.sk_bid;
  if(!uuid.test(roundId??'')||!uuid.test(bidId??'')||!pi.test(o.id??''))return result({error:'Invalid metadata'},400);
  try{
    const c=await api.rpc('event',{roundId,bidId,intentId:o.id});
    if(!c)return result({received:false},503);
    const p=await api.stripe.paymentIntents.retrieve(o.id,{},scoped(deps.env));
    if(!matches(c,p,deps.env)||p.amount_capturable!==0)return result({received:false},503);
    const outcome=p.status==='succeeded'&&p.amount_received===c.amountCents&&stripeId(p.payment_method)===c.paymentMethodId
      ?'paid':p.status==='canceled'&&p.amount_received===0?'failed':null;
    if(!outcome)return result({received:false},503);
    if(outcome==='paid'&&ordersOn(deps.env)){
      const order=await finalizeSandboxAuctionOrder({env:deps.env,orderRpc:api.orderRpc,claim:c,event,intent:p});
      return order?result({state:order.state,award:order.state==='paid',orderId:order.orderId}):result({received:false},503);
    }
    const out=await settle(api.rpc,c,outcome);
    return result(out,out.state==='reconcile'?503:200);
  }catch{return result({received:false},503);}
}
