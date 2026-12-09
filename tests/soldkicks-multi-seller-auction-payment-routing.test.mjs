import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {randomBytes} from 'node:crypto';
import {buildMultiSellerAuctionPaymentRouting} from '../src/lib/soldkicks-multi-seller-auction-payment-routing.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const platform='acct_1UhWcfL3kS8Xmdg8';
const scope='soldkicks_live_direct_marketplace_v1';
const sellerAccount='acct_TestFirstSeller',foreign='acct_TestSecondSeller';
const roomId=id(1),roundId=id(2),claimKey=id(3),sellerId=id(4),buyerId=id(5);
const c={roomId,roundId,claimKey,sellerId,buyerId,sellerAccount,customerId:'cus_AuctionBuyer',
  paymentMethodId:'pm_AuctionBuyer',intentId:'pi_ExactBoundIntent',amountCents:2000,feeCents:140,state:'charging'};
const f={roomId,roundId,sellerId,accountId:sellerAccount,kind:'independent',immutable:true};
const b={sellerId,accountId:sellerAccount,scope,kind:'independent',approved:true,tradeAllowed:true};
const verification={platformAccountId:platform,livemode:true,account:{
  id:sellerAccount,metadata:{profile_id:sellerId,soldkicks_direct_scope:scope},
  type:'standard',country:'US',controller:{stripe_dashboard:{type:'full'},requirement_collection:'stripe',
    fees:{payer:'account'},losses:{payments:'stripe'}},requirements:{disabled_reason:null,currently_due:[],
    past_due:[],pending_verification:[]},details_submitted:true,charges_enabled:true,payouts_enabled:true,
    capabilities:{card_payments:'active',transfers:'active'},
}};
const meta={soldkicks_auction_round:roundId,soldkicks_auction_claim:claimKey};
const intent={id:c.intentId,object:'payment_intent',livemode:true,currency:'usd',amount:2000,application_fee_amount:140,
  amount_received:0,amount_capturable:0,payment_method_types:['card'],payment_method:c.paymentMethodId,
  customer:c.customerId,capture_method:'automatic',confirmation_method:'automatic',
  metadata:meta,status:'requires_confirmation'};
const charge={object:'charge',id:'ch_ExactPaid',livemode:true,payment_intent:c.intentId};
const paid={...intent,status:'succeeded',amount_received:2000,latest_charge:charge};
const sdk=new Stripe('sk_test_'+randomBytes(20).toString('hex'));
const secret='whsec_'+randomBytes(20).toString('hex');
function setup({claim=c,binding=b,frozen=f,observed=intent,stripePlatform=platform,eligibility=verification,
 authClaim=claim}={}){
 const calls=[];
 const rpc=async(name,args)=>{
   calls.push([name,args]);
   if(name==='soldkicks_auction_read_multi_seller_claim'){
     assert.deepEqual(args,{p_round:roundId,p_claim:claimKey});return claim;
   }
   if(name==='soldkicks_auction_read_multi_seller_round'){
     assert.deepEqual(args,{p_room:roomId,p_round:roundId});return frozen;
   }
   if(name==='soldkicks_auction_read_multi_seller_binding'){assert.deepEqual(args,{p_actor:sellerId});return binding;}
   assert.equal(name,'soldkicks_auction_read_multi_seller_winner_auth_claim');
   return args.p_buyer===buyerId?authClaim:null;
 };
 const readStripe={webhooks:sdk.webhooks,accounts:{async retrieve(a){assert.equal(a,null);return {id:stripePlatform};}},
  paymentIntents:{async retrieve(pi,options,scoped){calls.push(['provider',pi,options,scoped]);return observed;}}};
 const readLiveAccount=async a=>{calls.push(['eligibility',a]);assert.equal(a,sellerAccount);return eligibility;};
 return {calls,flows:buildMultiSellerAuctionPaymentRouting({rpc,readStripe,readLiveAccount})};
}
function terminal(account,overrides={}){
 const payload=JSON.stringify({id:'evt_AuctionFirst',account,livemode:true,type:'payment_intent.succeeded',
   data:{object:{object:'payment_intent',id:c.intentId,livemode:true,metadata:meta}},...overrides});
 return new Request('https://fixture.soldkicks.invalid/stripe',{method:'POST',body:payload,
  headers:{'stripe-signature':sdk.webhooks.generateTestHeaderString({payload,secret})}});
}
const loc={roomId,roundId,claimKey};
const buyer={id:buyerId,isAnonymous:false,emailVerified:true};
test('new winner attempt dynamically routes one trusted, eligible exact frozen seller only',async()=>{
 const x=setup({claim:{...c,intentId:null,state:'reserved'}});
 assert.deepEqual((await x.flows.routeNewWinnerAttempt(loc)).accountOptions,{stripeAccount:sellerAccount});
 for(const bad of [
   setup({claim:{...c,intentId:null,state:'reserved'},binding:{...b,accountId:foreign}}),
   setup({claim:{...c,intentId:null,state:'reserved'},frozen:{...f,accountId:foreign}}),
   setup({claim:{...c,intentId:null,state:'reserved'},stripePlatform:'acct_UnknownPlatform'}),
   setup({claim:{...c,intentId:null,state:'reserved'},eligibility:{...verification,account:{...verification.account,payouts_enabled:false}}}),
 ])assert.deepEqual(await bad.flows.routeNewWinnerAttempt(loc),{state:'unavailable'});
});
test('bound winner can be read after current enrollment changes, but cannot be freshly confirmed',async()=>{
 const x=setup({binding:{...b,accountId:foreign}});
 assert.deepEqual((await x.flows.routeBoundWinnerIntent(loc)).accountOptions,{stripeAccount:sellerAccount});
 assert.equal(x.calls.some(([name])=>name==='soldkicks_auction_read_multi_seller_binding'),false);
 assert.deepEqual(await x.flows.routeBoundWinnerIntent({...loc,forConfirmation:true}),{state:'unavailable'});
 const ok=setup();
 assert.equal((await ok.flows.routeBoundWinnerIntent({...loc,forConfirmation:true})).state,'routed');
 const cross=setup({observed:{...intent,id:'pi_ForeignIntent'}});
 assert.equal((await cross.flows.routeBoundWinnerIntent(loc)).state,'unavailable');
});
test('real SDK signed Connect delivery is pinned to immutable account; replay reacquires same intent',async()=>{
 const x=setup({binding:{...b,accountId:foreign},observed:paid});
 const verify=x.flows.buildTerminalVerifier(secret);
 assert.deepEqual(await verify(terminal(foreign)),{unverified:true});
 assert.equal(x.calls.some(([name])=>name==='provider'),false);
 const first=await verify(terminal(sellerAccount)), replay=await verify(terminal(sellerAccount));
 assert.deepEqual(first,replay);
 assert.equal(first.provider.stripeAccount,sellerAccount);
 for(const row of x.calls.filter(([name])=>name==='provider'))
   assert.deepEqual(row,['provider',c.intentId,{expand:['latest_charge']},{stripeAccount:sellerAccount}]);
 assert.equal(x.calls.some(([name])=>name==='soldkicks_auction_read_multi_seller_binding'),false);
});
test('owner-authenticated browser 3DS can route only the winner, same card, same intent, same frozen account',async()=>{
 const observed={...intent,status:'requires_action',next_action:{type:'use_stripe_sdk'},client_secret:'never-exposed'};
 const x=setup({observed,binding:{...b,accountId:foreign}});
 const right=await x.flows.routeWinnerAuthentication({roomId,roundId,viewer:buyer});
 assert.equal(right.state,'authentication_required');
 assert.deepEqual(right.accountOptions,{stripeAccount:sellerAccount});
 assert.equal(JSON.stringify(right).includes('never-exposed'),false);
 assert.equal(x.calls.some(([name])=>name==='soldkicks_auction_read_multi_seller_binding'),false);
 const wrong=await x.flows.routeWinnerAuthentication({roomId,roundId,viewer:{...buyer,id:id(99)}});
 assert.equal(wrong.state,'unavailable');
 for(const alternate of [
   {...observed,payment_method:'pm_OtherCard'},{...observed,transfer_data:{destination:foreign}},
   {...observed,amount_received:1},{...observed,metadata:{...meta,sk_auction_verification:'pilot_live'}},
 ])assert.equal((await setup({observed:alternate}).flows.routeWinnerAuthentication({roomId,roundId,viewer:buyer})).state,'unavailable');
});
