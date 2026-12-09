import {isMultiSellerSandboxBuyerScope} from './soldkicks-multi-seller-auction-sandbox-buyer-scope.mjs';
import {isLiveAuctionBrowserScope} from './soldkicks-live-direct-auction-browser-scope.mjs';
import {isAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';

const id=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'_[A-Za-z0-9_]{3,140}$').test(x);
const key=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const ref=x=>typeof x==='string'?x:x?.id;
const metadataKey='soldkicks_private_auction_qa_buyer';
const setupVersion='soldkicks-direct-auction-card-v1';

export function buildAuctionPreviewStripeProvider({scope,stripe}){
  if(!isAuctionPreviewScope(scope))throw Error('Auction Sandbox is unavailable');
  return buildAuctionBuyerStripeProvider({scope,stripe});
}

export function buildMultiSellerSandboxBuyerStripeProvider({scope,stripe}){
  if(!isMultiSellerSandboxBuyerScope(scope))throw Error('Multi-seller auction Sandbox is unavailable');
  return buildAuctionBuyerStripeProvider({scope,stripe});
}

export function buildLiveAuctionBuyerStripeProvider({scope,stripe,bindLiveHoldIntent}){
  if(!isLiveAuctionBrowserScope(scope))throw Error('Auction buyer connection is unavailable');
  return buildAuctionBuyerStripeProvider({scope,stripe,bindLiveHoldIntent});
}

function buildAuctionBuyerStripeProvider({scope,stripe,bindLiveHoldIntent}){
  if(!stripe)throw Error('Auction buyer connection is unavailable');
  const live=isLiveAuctionBrowserScope(scope);
  const multi=isMultiSellerSandboxBuyerScope(scope);
  const sessionMode=live?'cs_live_':'cs_test_';
  const buyerMarker=live?'soldkicks_private_auction_live_buyer':metadataKey;
  const seller=scope.sellerAccountId;
  const account={stripeAccount:seller};
  async function assertSeller(requested){
    if(requested!==seller)throw Error('The auction Sandbox seller does not match');
    const platform=await stripe.accounts.retrieve();
    if(platform?.id!==scope.platformAccountId)throw Error('The Stripe Sandbox platform does not match');
    const connected=await stripe.accounts.retrieve(seller);
    if(connected?.id!==seller||connected.type!=='standard'||connected.charges_enabled!==true||
      connected.payouts_enabled!==true||multi&&connected.livemode===true||((live||multi)&&(connected.country!=='US'||connected.details_submitted!==true||
        connected.capabilities?.card_payments!=='active'||connected.controller?.stripe_dashboard?.type!=='full'||
        connected.controller?.fees?.payer!=='account'||connected.controller?.losses?.payments!=='stripe'||
        connected.requirements?.disabled_reason!=null||connected.requirements?.currently_due?.length!==0||
        connected.requirements?.past_due?.length!==0||connected.requirements?.pending_verification?.length!==0)))throw Error('The Stripe Sandbox seller is not ready');
  }
  const buyerAllowed=buyerId=>live?key(buyerId)&&buyerId!==scope.hostId&&buyerId!==scope.merchantProfileId:scope.buyerIds.includes(buyerId);
  function requireCustomer(customer,buyer){
    if(!id(customer?.id,'cus')||customer.deleted||customer.livemode!==live||
       !buyerAllowed(customer.metadata?.[buyerMarker])||
       (buyer!==undefined&&customer.metadata?.[buyerMarker]!==buyer))
      throw Error('Auction Sandbox customer does not match');
    return customer;
  }
  async function readCustomer(customerId,buyer){
    if(!id(customerId,'cus'))throw Error('Auction Sandbox customer is unavailable');
    const customer=requireCustomer(await stripe.customers.retrieve(customerId,{},account),buyer);
    if(customer.id!==customerId)throw Error('Auction Sandbox customer does not match');
    return customer;
  }
  function exactLaunch(url,room,status){
    return (!multi||scope.roomId===room)&&url===scope.origin+(multi?'/live/direct-auction-sandbox/':'/live/')+room+'?auctionCard='+status;
  }
  return {
    async requireSeller(){await assertSeller(seller);return true;},
    async reserveCustomer({buyerId,sellerAccount,customerId,roundId}){
      if(!buyerAllowed(buyerId)||(live&&!key(roundId))||(multi&&roundId!==scope.roundId))throw Error('Auction Sandbox buyer is unavailable');
      await assertSeller(sellerAccount);
      if(customerId)return (await readCustomer(customerId,buyerId)).id;
      const customer=await stripe.customers.create({metadata:{[buyerMarker]:buyerId}},
        {...account,idempotencyKey:(live?'sk-private-auction-live-customer-v1-'+roundId+'-':multi?'sk-multi-auction-qa-customer-v1-'+roundId+'-':'sk-private-auction-qa-customer-v1-')+buyerId});
      return requireCustomer(customer,buyerId).id;
    },
    async createSetupSession(params,{stripeAccount,idempotencyKey}){
      const m=params?.metadata;
      if(params?.mode!=='setup'||params.currency!=='usd'||params?.allowed_payment_method_types?.join(',')!=='card'||
        !id(params.customer,'cus')||m?.sk_scope!==setupVersion||multi&&m.sk_round!==scope.roundId||![m.sk_room,m.sk_round,m.sk_consent].every(key)||
        idempotencyKey!=='sk-auction-buyer-setup-'+m.sk_consent||
        Object.keys(m).length!==4||Object.keys(m).some(k=>params.setup_intent_data?.metadata?.[k]!==m[k])||
        !exactLaunch(params.success_url,m.sk_room,'complete')||!exactLaunch(params.cancel_url,m.sk_room,'canceled'))
        throw Error('Auction Sandbox setup is unavailable');
      await assertSeller(stripeAccount);
      await readCustomer(params.customer);
      const session=await stripe.checkout.sessions.create({mode:'setup',currency:'usd',customer:params.customer,
        allowed_payment_method_types:['card'],metadata:m,setup_intent_data:{metadata:m},
        success_url:params.success_url,cancel_url:params.cancel_url},{...account,idempotencyKey});
      if(session?.livemode!==live||!new RegExp('^'+sessionMode+'[A-Za-z0-9_]+$').test(session.id??''))
        throw Error('Auction Sandbox did not return a test Checkout session');
      return {stripeAccount:seller,session};
    },
    async readSession(sessionId,{stripeAccount,expand}){
      if(!new RegExp('^'+sessionMode+'[A-Za-z0-9_]+$').test(sessionId??'')||
        (expand!==undefined&&(!Array.isArray(expand)||expand.join(',')!=='setup_intent.payment_method')))
        throw Error('Auction Sandbox setup is unavailable');
      await assertSeller(stripeAccount);
      const session=await stripe.checkout.sessions.retrieve(sessionId,expand?{expand}:{},account);
      if(session?.livemode!==live||session.id!==sessionId)throw Error('Auction Sandbox setup is unavailable');
      return {stripeAccount:seller,session};
    },
    async authorizeAndRelease(input){
      const {roundId,buyerId,consentId,sellerAccount,customerId,paymentMethodId,amountCents,currency,
        replayUntil,idempotencyKey}=input;
      if(multi&&roundId!==scope.roundId||![roundId,consentId].every(key)||!buyerAllowed(buyerId)||!id(customerId,'cus')||!id(paymentMethodId,'pm')||
        amountCents!==1000||currency!=='usd'||!idempotencyKey?.startsWith('sk-entry-v1-')||
        !key(idempotencyKey.slice(12))||!(Date.now()<Date.parse(replayUntil)))
        throw Error('Auction Sandbox authorization is unavailable');
      await assertSeller(sellerAccount);
      await readCustomer(customerId,buyerId);
      const pm=await stripe.paymentMethods.retrieve(paymentMethodId,{},account);
      if(pm?.id!==paymentMethodId||pm.livemode!==live||pm.type!=='card'||ref(pm.customer)!==customerId)
        throw Error('Auction Sandbox card is unavailable');
      const attempt=idempotencyKey.slice(12);
      const metadata=live?{sk_auction_verification:'pilot_live',sk_round:roundId,sk_consent:consentId,
        sk_buyer:buyerId,sk_attempt:attempt}:{sk_auction_verification:'sandbox',sk_round:roundId,sk_consent:consentId};
      if(live&&typeof bindLiveHoldIntent!=='function')throw Error('Live authorization recording is unavailable');
      const created=await stripe.paymentIntents.create({amount:1000,currency:'usd',customer:customerId,
        payment_method:paymentMethodId,capture_method:'manual',
        // Endive rejects the legacy writable list. Keep the authorized
        // card-only upper bound on this isolated multi-seller Sandbox path.
        ...(multi?{allowed_payment_method_types:['card']}:{payment_method_types:['card']}),
        ...(live?{confirm:false}:{off_session:true,confirm:true}),metadata},
        {...account,idempotencyKey:live?idempotencyKey+'-create':idempotencyKey});
      if(!id(created?.id,'pi')||created.livemode!==live)throw Error('Auction authorization mode did not match');
      if(live){
        // Persist the exact Stripe object before the call that may leave an issuer hold.
        if(await bindLiveHoldIntent({p_round:roundId,p_buyer:buyerId,p_consent:consentId,p_attempt:attempt,
          p_seller_account:seller,p_customer:customerId,p_method:paymentMethodId,p_intent:created.id})!==true)
          throw Error('Live authorization could not be bound');
        const bound=await stripe.paymentIntents.retrieve(created.id,{},account);
        if(bound?.id!==created.id||bound.livemode!==true||bound.amount!==1000||bound.currency!=='usd'||
          bound.capture_method!=='manual'||bound.amount_received!==0||ref(bound.customer)!==customerId||
          ref(bound.payment_method)!==paymentMethodId||bound.application_fee_amount!=null||
          bound.transfer_data!=null||bound.on_behalf_of!=null||Object.keys(metadata).some(k=>bound.metadata?.[k]!==metadata[k]))
          throw Error('Live authorization binding did not match');
        if(bound.status==='requires_confirmation'&&bound.amount_capturable===0)
          await stripe.paymentIntents.confirm(created.id,{off_session:true},{...account,idempotencyKey:idempotencyKey+'-confirm'});
      }
      async function current(){
        const i=await stripe.paymentIntents.retrieve(created.id,{expand:['latest_charge']},account);
        const c=i?.latest_charge;
        if(i?.id!==created.id||i.livemode!==live||i.amount!==1000||i.currency!=='usd'||i.capture_method!=='manual'||
          i.amount_received!==0||ref(i.customer)!==customerId||ref(i.payment_method)!==paymentMethodId||
          i.transfer_data!=null||i.on_behalf_of!=null||i.application_fee_amount!=null||
          Object.keys(metadata).some(k=>i.metadata?.[k]!==metadata[k])||
          c?.object!=='charge'||!id(c.id,'ch')||c.livemode!==live||ref(c.payment_intent)!==i.id||
          c.amount!==1000||c.currency!=='usd'||c.captured!==false||c.amount_captured!==0||
          c.status!=='succeeded'||c.payment_method_details?.type!=='card')
          throw Error('Stripe Sandbox has not proven a zero-capture authorization');
        return i;
      }
      let intent=await current();
      if(intent.status==='requires_capture'&&intent.amount_capturable===1000){
        await stripe.paymentIntents.cancel(intent.id,{}, {...account,idempotencyKey:idempotencyKey+'-release'});
        intent=await current();
      }
      if(intent.status!=='canceled'||intent.amount_capturable!==0)
        throw Error('Stripe Sandbox has not confirmed authorization release');
      return {authenticatedProvider:true,sellerAccount:seller,customerId,paymentMethodId,
        intentId:intent.id,idempotencyKey,liveMode:live,captureMethod:'manual',status:'canceled',
        currency:'usd',authorizedCents:1000,releasedCents:1000,capturedCents:0,capturableCents:0,
        checkedAt:new Date().toISOString()};
    }
  };
}
