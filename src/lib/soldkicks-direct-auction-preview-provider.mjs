import {isAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';

const id=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'_[A-Za-z0-9_]{3,140}$').test(x);
const key=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const ref=x=>typeof x==='string'?x:x?.id;
const metadataKey='soldkicks_private_auction_qa_buyer';
const setupVersion='soldkicks-direct-auction-card-v1';

export function buildAuctionPreviewStripeProvider({scope,stripe}){
  if(!isAuctionPreviewScope(scope)||!stripe)throw Error('Auction Sandbox is unavailable');
  const seller=scope.sellerAccountId;
  const account={stripeAccount:seller};
  async function assertSeller(requested){
    if(requested!==seller)throw Error('The auction Sandbox seller does not match');
    const platform=await stripe.accounts.retrieve();
    if(platform?.id!==scope.platformAccountId)throw Error('The Stripe Sandbox platform does not match');
    const connected=await stripe.accounts.retrieve(seller);
    if(connected?.id!==seller||connected.type!=='standard'||connected.charges_enabled!==true||
      connected.payouts_enabled!==true)throw Error('The Stripe Sandbox seller is not ready');
  }
  const buyerAllowed=buyerId=>scope.buyerIds.includes(buyerId);
  function requireCustomer(customer,buyer){
    if(!id(customer?.id,'cus')||customer.deleted||customer.livemode!==false||
       !buyerAllowed(customer.metadata?.[metadataKey])||
       (buyer!==undefined&&customer.metadata?.[metadataKey]!==buyer))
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
    return url===scope.origin+'/live/'+room+'?auctionCard='+status;
  }
  return {
    async reserveCustomer({buyerId,sellerAccount,customerId}){
      if(!buyerAllowed(buyerId))throw Error('Auction Sandbox buyer is unavailable');
      await assertSeller(sellerAccount);
      if(customerId)return (await readCustomer(customerId,buyerId)).id;
      const customer=await stripe.customers.create({metadata:{[metadataKey]:buyerId}},
        {...account,idempotencyKey:'sk-private-auction-qa-customer-v1-'+buyerId});
      return requireCustomer(customer,buyerId).id;
    },
    async createSetupSession(params,{stripeAccount,idempotencyKey}){
      const m=params?.metadata;
      if(params?.mode!=='setup'||params.currency!=='usd'||params?.allowed_payment_method_types?.join(',')!=='card'||
        !id(params.customer,'cus')||m?.sk_scope!==setupVersion||![m.sk_room,m.sk_round,m.sk_consent].every(key)||
        idempotencyKey!=='sk-auction-buyer-setup-'+m.sk_consent||
        Object.keys(m).length!==4||Object.keys(m).some(k=>params.setup_intent_data?.metadata?.[k]!==m[k])||
        !exactLaunch(params.success_url,m.sk_room,'complete')||!exactLaunch(params.cancel_url,m.sk_room,'canceled'))
        throw Error('Auction Sandbox setup is unavailable');
      await assertSeller(stripeAccount);
      await readCustomer(params.customer);
      const session=await stripe.checkout.sessions.create({mode:'setup',currency:'usd',customer:params.customer,
        allowed_payment_method_types:['card'],metadata:m,setup_intent_data:{metadata:m},
        success_url:params.success_url,cancel_url:params.cancel_url},{...account,idempotencyKey});
      if(session?.livemode!==false||!/^cs_test_[A-Za-z0-9_]+$/.test(session.id??''))
        throw Error('Auction Sandbox did not return a test Checkout session');
      return {stripeAccount:seller,session};
    },
    async readSession(sessionId,{stripeAccount,expand}){
      if(!/^cs_test_[A-Za-z0-9_]+$/.test(sessionId??'')||
        (expand!==undefined&&(!Array.isArray(expand)||expand.join(',')!=='setup_intent.payment_method')))
        throw Error('Auction Sandbox setup is unavailable');
      await assertSeller(stripeAccount);
      const session=await stripe.checkout.sessions.retrieve(sessionId,expand?{expand}:{},account);
      if(session?.livemode!==false||session.id!==sessionId)throw Error('Auction Sandbox setup is unavailable');
      return {stripeAccount:seller,session};
    },
    async authorizeAndRelease(input){
      const {roundId,buyerId,consentId,sellerAccount,customerId,paymentMethodId,amountCents,currency,
        replayUntil,idempotencyKey}=input;
      if(![roundId,consentId].every(key)||!buyerAllowed(buyerId)||!id(customerId,'cus')||!id(paymentMethodId,'pm')||
        amountCents!==1000||currency!=='usd'||!idempotencyKey?.startsWith('sk-entry-v1-')||
        !key(idempotencyKey.slice(12))||!(Date.now()<Date.parse(replayUntil)))
        throw Error('Auction Sandbox authorization is unavailable');
      await assertSeller(sellerAccount);
      await readCustomer(customerId,buyerId);
      const pm=await stripe.paymentMethods.retrieve(paymentMethodId,{},account);
      if(pm?.id!==paymentMethodId||pm.livemode!==false||pm.type!=='card'||ref(pm.customer)!==customerId)
        throw Error('Auction Sandbox card is unavailable');
      const metadata={sk_auction_verification:'sandbox',sk_round:roundId,sk_consent:consentId};
      const created=await stripe.paymentIntents.create({amount:1000,currency:'usd',customer:customerId,
        payment_method:paymentMethodId,payment_method_types:['card'],capture_method:'manual',off_session:true,
        confirm:true,metadata},{...account,idempotencyKey});
      if(!id(created?.id,'pi')||created.livemode!==false)throw Error('Only Stripe Sandbox authorizations are permitted');
      async function current(){
        const i=await stripe.paymentIntents.retrieve(created.id,{expand:['latest_charge']},account);
        const c=i?.latest_charge;
        if(i?.id!==created.id||i.livemode!==false||i.amount!==1000||i.currency!=='usd'||i.capture_method!=='manual'||
          i.amount_received!==0||ref(i.customer)!==customerId||ref(i.payment_method)!==paymentMethodId||
          i.transfer_data!=null||i.on_behalf_of!=null||i.application_fee_amount!=null||
          Object.keys(metadata).some(k=>i.metadata?.[k]!==metadata[k])||
          c?.object!=='charge'||!id(c.id,'ch')||c.livemode!==false||ref(c.payment_intent)!==i.id||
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
        intentId:intent.id,idempotencyKey,liveMode:false,captureMethod:'manual',status:'canceled',
        currency:'usd',authorizedCents:1000,releasedCents:1000,capturedCents:0,capturableCents:0,
        checkedAt:new Date().toISOString()};
    }
  };
}
