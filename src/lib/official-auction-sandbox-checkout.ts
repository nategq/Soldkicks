import 'server-only';
import Stripe from 'stripe';
import {RequestError} from './server';

const stripeObjectId=(value:string|{id:string}|null)=>typeof value==='string'?value:value?.id;
const flow='soldkicks_official_auction_sandbox_setup_v1';
export async function officialPreviewStripe(key:string,account:string){
  try {
    const stripe=new Stripe(key,{timeout:12_000,maxNetworkRetries:1});
    if((await stripe.accounts.retrieve(null))?.id===account&&
      (await stripe.balance.retrieve())?.livemode===false)return stripe;
  } catch {/* Do not disclose provider error details to the operator. */}
  throw new RequestError('Wrong Official Auction Sandbox account or mode.',409);
}

export async function startOfficialAuctionCardSetup(stripe:Stripe,bidderId:string,requestId:string,auctionId:string,returnOrigin:string){
  const customer=await stripe.customers.create({metadata:{flow,bidder:bidderId}},{
    idempotencyKey:'official-auction-preview-customer-'+bidderId,
  });
  if(customer.livemode!==false||customer.metadata.bidder!==bidderId||customer.metadata.flow!==flow)
    throw new RequestError('Sandbox customer could not be verified',409);
  const returnUrl=returnOrigin+'/official-auction-sandbox?auction='+encodeURIComponent(auctionId);
  const meta={flow,bidder:bidderId,auction_id:auctionId};
  const session=await stripe.checkout.sessions.create({
    mode:'setup',currency:'usd',customer:customer.id,allowed_payment_method_types:['card'],
    metadata:meta,setup_intent_data:{metadata:meta},
    success_url:returnUrl+'&setup={CHECKOUT_SESSION_ID}',cancel_url:returnUrl,
  },{idempotencyKey:'official-auction-preview-setup-'+bidderId+'-'+requestId});
  if(session.livemode!==false||session.mode!=='setup'||session.status!=='open'||!session.url||
    new URL(session.url).origin!=='https://checkout.stripe.com')
    throw new RequestError('Sandbox card form could not be verified',409);
  return session.url;
}

export async function retrieveOfficialAuctionCard(stripe:Stripe,bidderId:string,auctionId:string,setupSessionId:string){
  if(!/^cs_test_[A-Za-z0-9]+$/.test(setupSessionId))throw new RequestError('Select a Sandbox test card first',409);
  const session=await stripe.checkout.sessions.retrieve(setupSessionId);
  const setupId=stripeObjectId(session.setup_intent);
  const customerId=stripeObjectId(session.customer);
  if(!setupId||!customerId||session.livemode!==false||session.mode!=='setup'||session.status!=='complete'||
    session.metadata?.flow!==flow||session.metadata.bidder!==bidderId||session.metadata.auction_id!==auctionId)
    throw new RequestError('This test card setup does not belong to your auction',409);
  const setup=await stripe.setupIntents.retrieve(setupId);
  const paymentMethodId=stripeObjectId(setup.payment_method);
  if(!paymentMethodId||setup.livemode!==false||setup.status!=='succeeded'||setup.usage!=='off_session'||
    stripeObjectId(setup.customer)!==customerId||setup.metadata?.flow!==flow||setup.metadata.bidder!==bidderId||
    setup.metadata.auction_id!==auctionId)
    throw new RequestError('Complete the Sandbox card setup first',409);
  return {customerId,paymentMethodId};
}
