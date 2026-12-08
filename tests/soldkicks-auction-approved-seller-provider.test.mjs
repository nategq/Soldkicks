import assert from 'node:assert/strict';
import test from 'node:test';
import {buildApprovedSellerAuctionProvider as build} from '../src/lib/soldkicks-auction-approved-seller-provider.mjs';
const platform='acct_Platform',seller='acct_Seller',round='round-id',profile='00000000-0000-4000-8000-000000000042';
function fixture(approved=true,capability='active',overrides={}){
 const writes=[];
 const intent={id:'pi_Test',livemode:true,status:'requires_confirmation',metadata:{soldkicks_auction_round:round}};
 const stripe={accounts:{retrieve:async id=>({id,type:'standard',country:'US',charges_enabled:true,payouts_enabled:true,
  details_submitted:true,metadata:{profile_id:profile,soldkicks_direct_scope:'soldkicks_live_direct_pilot_v1'},
  requirements:{currently_due:[],past_due:[],pending_verification:[],disabled_reason:null},
  capabilities:{card_payments:capability,transfers:'active'},controller:{requirement_collection:'stripe',stripe_dashboard:{type:'full'},losses:{payments:'stripe'},fees:{payer:'account'}},...overrides})},
  paymentIntents:{create:async(p,o)=>{writes.push(o);return intent;}, retrieve:async()=>intent,
   confirm:async(i,p,o)=>{writes.push(o);return {...intent,status:'succeeded'};}}};
 return {writes,provider:build({stripe,platformAccountId:platform,resolveSeller:async(r,a)=>r===round&&a===seller?{sellerAccount:seller,profileId:profile,approved}:null})};
}
test('eligible bound seller receives both stable direct payment lane keys',async()=>{
 const {provider,writes}=fixture();
 await provider.createIntent({metadata:{soldkicks_auction_round:round}},{stripeAccount:seller,idempotencyKey:'create-key'});
 await provider.confirmIntent('pi_Test',{off_session:true},{stripeAccount:seller,idempotencyKey:'confirm-key'});
 assert.deepEqual(writes,[{stripeAccount:seller,idempotencyKey:'create-key'},{stripeAccount:seller,idempotencyKey:'confirm-key'}]);
});
test('platform fallback, unknown, unapproved and ineligible sellers produce no mutations',async()=>{
 for(const [f,account] of [[fixture(),platform],[fixture(),'acct_Unknown'],[fixture(false),seller],[fixture(true,'inactive'),seller]]){
  await assert.rejects(f.provider.createIntent({metadata:{soldkicks_auction_round:round}},{stripeAccount:account}));
  await assert.rejects(f.provider.confirmIntent('pi_Test',{off_session:true},{stripeAccount:account}));
  assert.deepEqual(f.writes,[]);
 }
});

test('provider rejects drift in the independently approved profile or refreshed Stripe requirements',async()=>{
 for(const overrides of [{metadata:{profile_id:'unrelated'}},{details_submitted:false},
   {requirements:{currently_due:['external_account'],past_due:[],pending_verification:[],disabled_reason:null}}]){
  const {provider,writes}=fixture(true,'active',overrides);
  await assert.rejects(provider.createIntent({metadata:{soldkicks_auction_round:round}},{stripeAccount:seller}));
  assert.deepEqual(writes,[]);
 }
});

test('cancel transport rereads intent and refuses to cancel a different, challenged, or captured payment',async()=>{
 const claim={roundId:round,claimKey:'claim',customerId:'cus_Buyer',paymentMethodId:'pm_Exact',amountCents:1200,feeCents:84};
 const intent={id:'pi_Bound',livemode:true,status:'requires_payment_method',payment_method:'pm_Exact',
  customer:'cus_Buyer',amount:1200,currency:'usd',application_fee_amount:84,capture_method:'automatic',
  amount_received:0,amount_capturable:0,metadata:{soldkicks_auction_round:round,soldkicks_auction_claim:'claim'},
  last_payment_error:{code:'card_declined',decline_code:'insufficient_funds'}};
 for(const override of [{status:'requires_action'},{status:'succeeded',amount_received:1200},{id:'pi_Wrong'},
  {last_payment_error:{code:'authentication_required'}},{}]){
  const writes=[];
  const provider=build({platformAccountId:platform,resolveSeller:async()=>({sellerAccount:seller,profileId:profile,approved:true}),
   stripe:{accounts:{retrieve:async id=>({id,type:'standard',country:'US',charges_enabled:true,payouts_enabled:true,details_submitted:true,
     capabilities:{card_payments:'active',transfers:'active'},requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]},
     controller:{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'}},
     metadata:{profile_id:profile,soldkicks_direct_scope:'soldkicks_live_direct_pilot_v1'}})},
    paymentIntents:{retrieve:async()=>({...intent,...override}),cancel:async(id,p,o)=>{
     writes.push([id,p,o]);return {...intent,status:'canceled'};
    }}}
  });
  await provider.cancelDefinitiveDecline('pi_Bound',claim,{stripeAccount:seller,idempotencyKey:'exact'});
  assert.deepEqual(writes,Object.keys(override).length?[]:[['pi_Bound',{},{stripeAccount:seller,idempotencyKey:'exact'}]]);
 }
});
