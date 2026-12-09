// Dormant adapters for the multi-seller release. No route or live environment
// setting activates this module. Server composition supplies private DB and
// purpose-limited Stripe dependencies; HTTP parameters never select an account.
import {buildMultiSellerAuctionRouting} from './soldkicks-multi-seller-auction-routing.mjs';
import {buildAuctionStripeEventVerifier} from './soldkicks-live-direct-auction-stripe-event.mjs';
import {productionConnectPlatform as platform} from './soldkicks-auction-worker-http.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const providerId=(x,prefix)=>typeof x==='string'&&new RegExp('^'+prefix+'_[A-Za-z0-9]{4,120}$').test(x);
const account=x=>providerId(x,'acct')&&x!==platform;
const ref=x=>typeof x==='string'?x:x?.id??null;
const unavailable=()=>({state:'unavailable'});
const supportedMetadata=(meta,c)=>meta?.soldkicks_auction_round===c.roundId&&
  meta?.soldkicks_auction_claim===c.claimKey&&meta?.sk_auction_verification==null;
const fields=['roundId','claimKey','buyerId','sellerId','sellerAccount','customerId','paymentMethodId','intentId','amountCents','feeCents','state'];
const sameClaim=(a,b)=>fields.every(k=>a?.[k]===b?.[k]);
const exactClaim=(c,f,claimKey)=>c?.roomId===f.roomId&&c.roundId===f.roundId&&c.claimKey===claimKey&&
  c.sellerId===f.sellerId&&c.sellerAccount===f.accountId&&uuid(c.buyerId)&&c.buyerId!==f.sellerId&&
  providerId(c.customerId,'cus')&&providerId(c.paymentMethodId,'pm')&&
  (c.intentId===null||providerId(c.intentId,'pi'))&&Number.isSafeInteger(c.amountCents)&&
  c.amountCents>=500&&c.amountCents<=1000000&&c.feeCents===Math.floor((c.amountCents*7+50)/100);
const exactRound=(f,ids)=>f?.roomId===ids.roomId&&f.roundId===ids.roundId&&f.immutable===true&&
  f.kind==='independent'&&uuid(f.sellerId)&&account(f.accountId);
const exactProviderIntent=(t,c)=>t?.id===c.intentId&&t.object==='payment_intent'&&t.livemode===true&&
  t.currency==='usd'&&t.amount===c.amountCents&&t.application_fee_amount===c.feeCents&&
  t.capture_method==='automatic'&&ref(t.customer)===c.customerId&&t.transfer_data==null&&
  t.transfer_group==null&&t.on_behalf_of==null&&Array.isArray(t.payment_method_types)&&
  t.payment_method_types.join(',')==='card'&&supportedMetadata(t.metadata,c);
const trustedPlatform=async stripe=>(await stripe.accounts.retrieve(null))?.id===platform;

export function buildMultiSellerAuctionPaymentRouting({rpc,readLiveAccount,readStripe}={}){
  if(typeof rpc!=='function'||typeof readLiveAccount!=='function'||!readStripe)throw Error('Missing private auction ports');
  const readFrozenAuctionSeller=({roomId,roundId})=>rpc('soldkicks_auction_read_multi_seller_round',
    {p_room:roomId,p_round:roundId});
  const current=buildMultiSellerAuctionRouting({
    readVerifiedSeller:async()=>null,
    readSellerBinding:actor=>rpc('soldkicks_auction_read_multi_seller_binding',{p_actor:actor}),
    readFrozenAuctionSeller,readLiveAccount,
  });
  const readFrozenClaim=(roundId,claimKey)=>rpc('soldkicks_auction_read_multi_seller_claim',{p_round:roundId,p_claim:claimKey});
  async function reconcileRoute(roundId,claimKey,roomId=undefined,reader=readFrozenClaim){
    if(!uuid(roundId)||!uuid(claimKey)||(roomId!==undefined&&!uuid(roomId)))return null;
    const c=await reader(roundId,claimKey);
    const ids={roomId:c?.roomId,roundId};
    if(!uuid(ids.roomId)||(roomId!==undefined&&ids.roomId!==roomId))return null;
    const f=await readFrozenAuctionSeller(ids);
    return exactRound(f,ids)&&exactClaim(c,f,claimKey)?{claim:c,frozen:f}:null;
  }
  return {
    // Only prospective workers use current seller eligibility. Historic
    // account evidence remains immutable for previously created payments.
    async routeNewWinnerAttempt({roomId,roundId,claimKey}={}){
      try{
        const x=await reconcileRoute(roundId,claimKey,roomId);
        if(!x||x.claim.state!=='reserved'||x.claim.intentId!==null||!await trustedPlatform(readStripe))return unavailable();
        const eligible=await current.resolveAuction({roomId,roundId});
        if(eligible.state!=='eligible'||eligible.sellerId!==x.frozen.sellerId||eligible.sellerAccount!==x.frozen.accountId||
          eligible.commissionBasisPoints!==700)return unavailable();
        const y=await reconcileRoute(roundId,claimKey,roomId);
        if(!y||!sameClaim(x.claim,y.claim))return unavailable();
        return {state:'routed',claim:y.claim,accountOptions:{stripeAccount:y.frozen.accountId}};
      }catch{return unavailable();}
    },

    // The worker resumes only its exact bound Intent. A new off-session
    // confirmation is permitted only while current eligibility is still
    // valid; a read-only reconciliation can continue for a past enrollment.
    async routeBoundWinnerIntent({roomId,roundId,claimKey,forConfirmation=false}={}){
      try{
        const x=await reconcileRoute(roundId,claimKey,roomId);
        const c=x?.claim;
        if(!c||c.state!=='charging'||!c.intentId||!await trustedPlatform(readStripe))return unavailable();
        const provider=await readStripe.paymentIntents.retrieve(c.intentId,{}, {stripeAccount:c.sellerAccount});
        if(!exactProviderIntent(provider,c))return unavailable();
        if(forConfirmation){
          if(provider.status!=='requires_confirmation'||ref(provider.payment_method)!==c.paymentMethodId||
              provider.amount_received!==0||provider.amount_capturable!==0)return unavailable();
          const eligible=await current.resolveAuction({roomId,roundId});
          if(eligible.state!=='eligible'||eligible.sellerId!==c.sellerId||
            eligible.sellerAccount!==c.sellerAccount||eligible.commissionBasisPoints!==700)return unavailable();
        }
        const y=await reconcileRoute(roundId,claimKey,roomId);
        if(!y||!sameClaim(c,y.claim))return unavailable();
        return {state:'routed',claim:c,intentId:c.intentId,accountOptions:{stripeAccount:c.sellerAccount}};
      }catch{return unavailable();}
    },

    // No current-enrollment lookup for past payment readback. Stripe events
    // must first verify the signature and match the frozen connected account,
    // and then the same Intent must be read from that account on our platform.
    buildTerminalVerifier(signingSecret){
      return buildAuctionStripeEventVerifier({
        stripe:{webhooks:readStripe.webhooks,paymentIntents:{async retrieve(...args){
          if(!await trustedPlatform(readStripe))throw Error('Auction Stripe platform does not match');
          return readStripe.paymentIntents.retrieve(...args);
        }}},
        signingSecret,platformAccountId:platform,expectedLivemode:true,allowSignedIgnore:true,
        readFrozenClaim:async(roundId,claimKey)=>(await reconcileRoute(roundId,claimKey))?.claim??null,
      });
    },

    // The controller may pass only a verified user obtained from server Auth.
    // No client secret or payment write is exposed by this staged adapter.
    async routeWinnerAuthentication({roomId,roundId,viewer}={}){
      try{
        if(!uuid(roomId)||!uuid(roundId)||!uuid(viewer?.id)||viewer.emailVerified!==true||
          viewer.isAnonymous!==false)return unavailable();
        const load=()=>rpc('soldkicks_auction_read_multi_seller_winner_auth_claim',
          {p_room:roomId,p_round:roundId,p_buyer:viewer.id});
        const found=await load();
        const x=await reconcileRoute(roundId,found?.claimKey,roomId);
        const c=x?.claim;
        if(!c||c.buyerId!==viewer.id||c.state!=='charging'||!c.intentId||!sameClaim(c,found)||
          !await trustedPlatform(readStripe))return unavailable();
        const provider=await readStripe.paymentIntents.retrieve(c.intentId,{}, {stripeAccount:c.sellerAccount});
        if(!exactProviderIntent(provider,c)||!sameClaim(c,await load()))return unavailable();
        const action=provider.status==='requires_action'&&provider.next_action?.type==='use_stripe_sdk'&&
          provider.amount_received===0&&provider.amount_capturable===0&&ref(provider.payment_method)===c.paymentMethodId;
        const issuer=provider.last_payment_error;
        const retry=provider.status==='requires_payment_method'&&provider.amount_received===0&&
          provider.amount_capturable===0&&provider.next_action==null&&
          (issuer?.code==='authentication_required'||issuer?.decline_code==='authentication_required')&&
          (ref(provider.payment_method)===c.paymentMethodId||(!ref(provider.payment_method)&&ref(issuer?.payment_method)===c.paymentMethodId))&&
          (!ref(issuer?.payment_method)||ref(issuer.payment_method)===c.paymentMethodId);
        return action||retry?{state:'authentication_required',claim:c,intentId:c.intentId,
          accountOptions:{stripeAccount:c.sellerAccount},requiresSameCardConfirmation:retry}:unavailable();
      }catch{return unavailable();}
    },
  };
}
