import {isAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';
import {buildAuctionSettlementStore} from './soldkicks-live-direct-auction-settlement-store.mjs';
import {buildAuctionStripeEventVerifier} from './soldkicks-live-direct-auction-stripe-event.mjs';
import {reconcileAuctionTerminal} from './soldkicks-live-direct-auction-timer-worker.mjs';

import {hasExactDirectAuctionPilotScope,pilotSellerAccount,productionConnectPlatform} from './soldkicks-auction-worker-http.mjs';

const endpoint='/api/webhooks/stripe-auction-winner';
const origin='https://soldkicks.com';
const platform=productionConnectPlatform;
export function auctionTerminalDrainScope(env){
  const key=env?.SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY;
  const secret=env?.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_SECRET;
  if(!env||!hasExactDirectAuctionPilotScope(env)||
    !/^rk_live_[A-Za-z0-9]{16,}$/.test(key??'')||!/^whsec_[A-Za-z0-9]{16,}$/.test(secret??'')||
    [env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY,
      env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_KEY,env.SOLDKICKS_DIRECT_AUCTION_WORKER_KEY,env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY,
      env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_READ_KEY].includes(key)||
    [env.STRIPE_WEBHOOK_SECRET,env.STRIPE_LIVE_WEBHOOK_SECRET,env.STRIPE_WEBHOOK_SECRET_LIVE,
      env.STRIPE_WEBHOOK_SIGNING_SECRET,env.STRIPE_LIVE_PAYOUT_WEBHOOK_SECRET,env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_WEBHOOK_SECRET,
      env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_WEBHOOK_SECRET,env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_WEBHOOK_SECRET]
      .includes(secret))return null;
  return {key,secret,platform};
}
const answer=(status,body)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const verifiedSeller=pilotSellerAccount;
function auctionTerminalVerifySecret(env){
  const secret=env?.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_SECRET;
  if(env?.VERCEL_ENV!=='production'||env.STRIPE_MODE!=='test'||env.NEXT_PUBLIC_APP_URL!==origin||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://aloahvgxogdhyflipppr.supabase.co'||
    env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE!=='verify'||
    env.SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT!==verifiedSeller||
    env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY==='approved'||env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='live'||
    !/^whsec_[A-Za-z0-9]{16,}$/.test(secret??'')||
    [env.STRIPE_WEBHOOK_SECRET,env.STRIPE_LIVE_WEBHOOK_SECRET,env.STRIPE_WEBHOOK_SECRET_LIVE,
      env.STRIPE_WEBHOOK_SIGNING_SECRET,env.STRIPE_LIVE_PAYOUT_WEBHOOK_SECRET,env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_WEBHOOK_SECRET,
      env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_WEBHOOK_SECRET,env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_WEBHOOK_SECRET].includes(secret))
    return null;
  return secret;
}

async function verifyDirectAuctionRouting(request,secret,verifySignature){
  const signature=request.headers.get('stripe-signature');
  if(!signature||signature.length>4096||typeof verifySignature!=='function')
    return answer(400,{error:'Unverified delivery'});
  const reader=request.body?.getReader();
  if(!reader)return answer(400,{error:'Unverified delivery'});
  try{
    const chunks=[];let size=0;
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;
      if(size>256*1024){await reader.cancel();return answer(400,{error:'Unverified delivery'});}
      chunks.push(Buffer.from(value));
    }
    if(!size)return answer(400,{error:'Unverified delivery'});
    const event=await verifySignature(Buffer.concat(chunks,size),signature,secret,300);
    const object=event?.data?.object;
    if(event?.livemode!==true||event.account!==verifiedSeller||!/^evt_[A-Za-z0-9_]+$/.test(event.id??''))
      return answer(400,{error:'Unverified delivery'});
    if(event.type==='account.updated'&&object?.object==='account'&&object.id===verifiedSeller)
      return answer(200,{received:true,state:'seller_account_event_route_verified_read_only'});
    // Do not acknowledge a terminal payment that was never settled. Stripe
    // may retry it later; this mode never reads or modifies an auction claim.
    if(['payment_intent.succeeded','payment_intent.canceled'].includes(event.type)&&
      object?.object==='payment_intent'&&object.livemode===true&&/^pi_[A-Za-z0-9_]+$/.test(object.id??''))
      return answer(503,{error:'Settlement is disabled'});
    return answer(400,{error:'Unverified delivery'});
  }catch{return answer(400,{error:'Unverified delivery'});}
  finally{reader.releaseLock();}
}

export async function receiveDirectAuctionTerminal(request,{env,makeStripe,rpc,verifySignature}){
  const url=new URL(request.url);
  if(url.origin!==origin||url.pathname!==endpoint||url.search||request.method!=='POST')
    return answer(404,{error:'Unavailable'});
  if(env?.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE==='verify'){
    const secret=auctionTerminalVerifySecret(env);
    return secret?verifyDirectAuctionRouting(request,secret,verifySignature):answer(404,{error:'Unavailable'});
  }
  const scope=auctionTerminalDrainScope(env);
  if(!scope)return answer(404,{error:'Unavailable'});
  try{
    const stripe=makeStripe(scope.key);
    const store=buildAuctionSettlementStore(rpc);
    const verify=buildAuctionStripeEventVerifier({
      stripe:{webhooks:stripe.webhooks,paymentIntents:{async retrieve(...args){
        if((await stripe.accounts.retrieve(null))?.id!==scope.platform)throw Error('Auction platform mismatch');
        return stripe.paymentIntents.retrieve(...args);
      }}},signingSecret:scope.secret,platformAccountId:scope.platform,expectedLivemode:true,
      readFrozenClaim:store.readFrozenClaim,allowSignedIgnore:true,expectedSellerAccount:pilotSellerAccount,
    });
    const evidence=await verify(request);
    if(evidence?.ignored)return answer(200,{received:true});
    if(evidence?.unverified)return answer(503,{error:'Retry delivery'});
    if(!evidence)return answer(400,{error:'Unverified delivery'});
    if(evidence.charge&&(evidence.charge.disputed!==false||evidence.charge.refunded!==false||
      evidence.charge.amount_refunded!==0||evidence.charge.transfer!=null||evidence.charge.transfer_data!=null||
      evidence.charge.on_behalf_of!=null||evidence.charge.transfer_group!=null||evidence.charge.payment_method_details?.type!=='card'||
      (evidence.type==='payment_intent.canceled'&&(evidence.charge.paid!==false||evidence.charge.status!=='failed'))))
      return answer(503,{error:'Retry delivery'});
    const result=await reconcileAuctionTerminal(request,{
      verifySignedEvent:async()=>evidence,
      store:{...store,async commitVerifiedTerminal({claim,eventId,intentId,action}){
        const out=await rpc('soldkicks_auction_consume_verified_terminal',{p_round:claim.roundId,p_claim:claim.claimKey,
          p_event:eventId,p_intent:intentId,p_action:action});
        // A paid order is already atomic and permanent. If the separate pin
        // release is uncertain, a signed replay resumes cleanup only.
        if(action==='paid_order'&&['applied','duplicate'].includes(out)){
          const release=await rpc('soldkicks_auction_release_paid_room',{p_round:claim.roundId});
          if(!['applied','duplicate'].includes(release))return 'review';
        }
        return out;
      }},
    });
    if(result.state==='applied'||result.state==='duplicate')return answer(200,{received:true});
    // Durable moderation quarantine is a terminal delivery acknowledgement,
    // not a paid order or a refund. Do not clear the pin or relist.
    if(result.state==='quarantined')return answer(200,{received:true,state:'quarantined'});
  }catch{ /* Never disclose provider or private-order details. */ }
  return answer(503,{error:'Retry delivery'});
}


const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export async function readDirectWinnerStripeReceipt({stripe,platformId,evidence,expectedAmount,expectedIntent,previewScope=undefined}){
  const sandbox=isAuctionPreviewScope(previewScope);
  if(previewScope!==undefined&&(!sandbox||previewScope.platformAccountId!==platformId||
    previewScope.sellerAccountId!==evidence?.sellerAccount))return null;
  const live=!sandbox;
  if(evidence?.grossCents!==expectedAmount||evidence?.intentId!==expectedIntent||
    !uuid.test(evidence?.roundId??'')||!uuid.test(evidence?.claimKey??'')||
    !/^pi_[A-Za-z0-9]+$/.test(expectedIntent??'')||!/^acct_[A-Za-z0-9]+$/.test(evidence?.sellerAccount??'')||
    evidence.sellerAccount===platformId||!Number.isSafeInteger(expectedAmount)||expectedAmount<50||
    evidence.feeCents!==Math.floor((7*expectedAmount+50)/100))return null;
  try {
    if((await stripe.accounts.retrieve())?.id!==platformId)return null;
    const current=await stripe.paymentIntents.retrieve(evidence.intentId,
      {expand:['latest_charge']},{stripeAccount:evidence.sellerAccount});
    const charge=current?.latest_charge;
    if(current?.id!==evidence.intentId||current.livemode!==live||current.status!=='succeeded'||
      current.amount!==evidence.grossCents||current.amount_received!==evidence.grossCents||
      current.currency!=='usd'||current.application_fee_amount!==evidence.feeCents||
      current.transfer_data!=null||current.on_behalf_of!=null||
      current.metadata?.soldkicks_auction_round!==evidence.roundId||
      current.metadata?.soldkicks_auction_claim!==evidence.claimKey||
      charge?.object!=='charge'||charge.payment_intent!==current.id||charge.livemode!==live||
      charge.paid!==true||charge.status!=='succeeded'||charge.captured!==true||
      charge.currency!=='usd'||charge.amount_captured!==evidence.grossCents||
      typeof charge.receipt_url!=='string')return null;
    const url=new URL(charge.receipt_url);
    return url.origin==='https://pay.stripe.com'&&!url.username&&!url.password&&!url.hash&&
      url.pathname.startsWith('/receipts/payment/')?url.href:null;
  }catch{return null;}
}
