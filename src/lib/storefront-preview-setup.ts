import Stripe from 'stripe';
import {admin,origin,RequestError,requireListingTradeAccess} from '@/lib/server';
import {stripeApiKey} from '@/lib/stripe-environment';
import {storefrontCheckoutMetadata,storefrontSettlementEnabled,stripeHostedTestCheckoutUrl} from '@/lib/storefront-preview-policy';

type Buyer={id:string;stripe_customer_id:string|null};

function previewStripe(){
  if(!storefrontSettlementEnabled(process.env))throw new RequestError('Storefront test settlement is unavailable.',409);
  return new Stripe(stripeApiKey(process.env,false));
}

export async function startStorefrontPreviewSetup(buyer:Buyer,listingId:string,amount:number){
  const billing=previewStripe();
  const client=admin();
  const {data:item,error}=await client.from('sneaker_listings').select('seller_id,status,moderated_at,storefront_duration_seconds,storefront_starts_at,ends_at,price_cents,high_bid_cents,high_bidder_id')
    .eq('id',listingId).maybeSingle();
  if(error)throw error;
  const now=Date.now();
  if(!item||item.moderated_at||item.seller_id===buyer.id||item.high_bidder_id===buyer.id||item.status!=='active'
    ||item.storefront_duration_seconds==null||!item.storefront_starts_at||!item.ends_at
    ||Date.parse(item.storefront_starts_at)>now||Date.parse(item.ends_at)<=now)
    throw new RequestError('This Preview bid is not open or eligible.',409);
  if(amount!==(item.high_bid_cents==null?item.price_cents:item.high_bid_cents+500))
    throw new RequestError('The bid amount changed. Refresh and review the new amount.',409);

  await requireListingTradeAccess(listingId,buyer.id);
  let customer=buyer.stripe_customer_id;
  if(!customer){
    const created=await billing.customers.create({metadata:{profile_id:buyer.id}},{idempotencyKey:'buyer-'+buyer.id});
    if(created.livemode||created.metadata.profile_id!==buyer.id)throw new Error('Test customer scope mismatch');
    const {data:bound,error:saveError}=await client.from('marketplace_profiles').update({stripe_customer_id:created.id})
      .eq('id',buyer.id).is('stripe_customer_id',null).select('id').maybeSingle();
    if(saveError)throw saveError;
    if(!bound)throw new RequestError('Refresh after setting up your buyer profile.',409);
    customer=created.id;
  }
  const profile=await billing.customers.retrieve(customer);
  if(profile.deleted||profile.livemode||profile.metadata.profile_id!==buyer.id)
    throw new RequestError('This Stripe test customer does not match your profile.',409);

  const metadata=storefrontCheckoutMetadata(buyer.id,listingId,amount);
  const returnPath='/sellers/'+item.seller_id+'?listing='+listingId;
  const session=await billing.checkout.sessions.create({
    mode:'setup',customer,currency:'usd',allowed_payment_method_types:['card'],
    metadata,setup_intent_data:{metadata,description:'SoldKicks sandbox storefront bid only'},
    success_url:origin()+returnPath+'&storefront_setup={CHECKOUT_SESSION_ID}',
    cancel_url:origin()+returnPath,
    custom_text:{submit:{message:'Stripe Sandbox only. No real payment or funds hold. If you place the bid and win, SoldKicks attempts one test payment for your winning amount.'}},
  },{idempotencyKey:'storefront-test-setup-'+buyer.id+'-'+listingId+'-'+amount+'-'+Math.floor(Date.now()/600000)});
  const url=stripeHostedTestCheckoutUrl(session.url);
  if(session.livemode||!url||!session.id.startsWith('cs_test_'))throw new Error('Unexpected Setup Checkout scope');
  return {url};
}

export async function setupIntentFromStorefrontSession(buyer:Buyer,listingId:string,amount:number,sessionId:string){
  const billing=previewStripe();
  const session=await billing.checkout.sessions.retrieve(sessionId);
  const customer=typeof session.customer==='string'?session.customer:session.customer?.id;
  const metadata=storefrontCheckoutMetadata(buyer.id,listingId,amount);
  if(session.livemode||session.mode!=='setup'||session.status!=='complete'||!buyer.stripe_customer_id
    ||customer!==buyer.stripe_customer_id||Object.entries(metadata).some(([key,value])=>session.metadata?.[key]!==value)
    ||typeof session.setup_intent!=='string')
    throw new RequestError('Test setup does not match this bid. Refresh and set up a card for the current amount.',409);
  return session.setup_intent;
}
