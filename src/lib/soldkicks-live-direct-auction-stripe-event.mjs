// Dormant Stripe signature + same-account API verification for the winner
// worker. No route imports this module and no secrets are read from the env.
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const stripeId=(value,prefix)=>typeof value==='string'&&new RegExp('^'+prefix+'_[A-Za-z0-9]+$').test(value);
const terminalTypes=new Set(['payment_intent.succeeded','payment_intent.canceled']);
const maxBytes=256*1024;

async function rawBody(request){
  const reader=request.body?.getReader();
  if(!reader)return null;
  try{
    const chunks=[];
    let size=0;
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxBytes){await reader.cancel();return null;}
      chunks.push(Buffer.from(value));
    }
    return size?Buffer.concat(chunks,size):null;
  }finally{reader.releaseLock();}
}

// Only a provider-signed envelope is returned. Callers still enforce exact
// event type, mode, merchant ownership, and disposition for their own lane.
export async function readSignedAuctionStripeEvent(request,stripe,signingSecret){
  if(request?.method!=='POST'||typeof request.headers?.get!=='function'||
     !/^whsec_[A-Za-z0-9]{16,}$/.test(signingSecret??''))return null;
  const signature=request.headers.get('stripe-signature');
  if(!signature||signature.length>4096)return null;
  const body=await rawBody(request);
  if(!body)return null;
  try{return await stripe.webhooks.constructEventAsync(body,signature,signingSecret,300);}
  catch{return null;}
}

// readFrozenClaim is a private, service-only lookup. A signed event never
// chooses the account or Intent queried: both come from that exact DB claim.
export function buildAuctionStripeEventVerifier({stripe,signingSecret,platformAccountId,expectedLivemode,readFrozenClaim,allowSignedIgnore=false,expectedSellerAccount=undefined}){
  // Required compile-time/server composition input; never accept mode from the request.
  if(typeof expectedLivemode!=='boolean'||!/^whsec_[A-Za-z0-9]{16,}$/.test(signingSecret??'')||
    !stripeId(platformAccountId,'acct')||(expectedSellerAccount!==undefined&&
      (!stripeId(expectedSellerAccount,'acct')||expectedSellerAccount===platformAccountId))||typeof readFrozenClaim!=='function'||
    typeof stripe?.webhooks?.constructEventAsync!=='function'||
    typeof stripe?.paymentIntents?.retrieve!=='function')throw new Error('Missing Stripe verification ports');
  return async request=>{
    const event=await readSignedAuctionStripeEvent(request,stripe,signingSecret);
    if(!event)return null;
    const snapshot=event?.data?.object;
    const roundId=snapshot?.metadata?.soldkicks_auction_round;
    const claimKey=snapshot?.metadata?.soldkicks_auction_claim;
    if(allowSignedIgnore&&event?.livemode===expectedLivemode&&stripeId(event.id,'evt')&&
      (!terminalTypes.has(event.type)||(expectedSellerAccount!==undefined&&event.account!==expectedSellerAccount)||
        (!roundId&&!claimKey)))return {ignored:true};
    if(!terminalTypes.has(event?.type)||event.livemode!==expectedLivemode||
       !stripeId(event.id,'evt')||!stripeId(event.account,'acct')||event.account===platformAccountId||
       (expectedSellerAccount!==undefined&&event.account!==expectedSellerAccount)||
       snapshot?.object!=='payment_intent'||snapshot.livemode!==expectedLivemode||!stripeId(snapshot.id,'pi')||
       !uuid.test(roundId??'')||!uuid.test(claimKey??''))return null;

    const claim=await readFrozenClaim(roundId,claimKey);
    if(claim?.roundId!==roundId||claim.claimKey!==claimKey||
      claim.sellerAccount!==event.account||claim.intentId!==snapshot.id)return allowSignedIgnore?{unverified:true}:null;
    const current=await stripe.paymentIntents.retrieve(claim.intentId,
      {expand:['latest_charge']},{stripeAccount:claim.sellerAccount});
    if(current?.id!==claim.intentId||current.object!=='payment_intent'||current.livemode!==expectedLivemode||
      current.metadata?.soldkicks_auction_round!==roundId||
      current.metadata?.soldkicks_auction_claim!==claimKey||
      current.status!==(event.type==='payment_intent.succeeded'?'succeeded':'canceled'))return allowSignedIgnore?{unverified:true}:null;
    const last=current.latest_charge;
    if(last!==null&&(last?.object!=='charge'||!stripeId(last.id,'ch')||
       last.payment_intent!==current.id||last.livemode!==expectedLivemode))return allowSignedIgnore?{unverified:true}:null;
    if(last===null&&event.type!=='payment_intent.canceled')return allowSignedIgnore?{unverified:true}:null;
    return {eventId:event.id,type:event.type,roundId,claimKey,
      provider:{stripeAccount:claim.sellerAccount,intent:{...current,latest_charge:last?.id??null}},
      charge:last,chargeAbsent:last===null};
  };
}
