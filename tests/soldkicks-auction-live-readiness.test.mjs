import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import Stripe from 'stripe';
import {handleAuctionLiveReadiness as verify} from '../src/lib/soldkicks-auction-live-readiness.mjs';
const path='https://soldkicks.com/api/internal/auction-live-verify';
const pilot='acct_1Uk6uMQ6vSdwFPCm',platform='acct_1UhWcfL3kS8Xmdg8';
const env={VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
 NEXT_PUBLIC_APP_URL:'https://soldkicks.com',SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY:'enabled',
 SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE:'00000000-0000-4000-8000-000000000001',SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT:pilot,
 SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_READ_KEY:('rk_live_'+randomBytes(18).toString('hex')),
 SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_TOKEN:'SyntheticReadinessBearerFixtureOnly',
 SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_WEBHOOK_SECRET:('whsec_'+randomBytes(18).toString('hex'))};
const sdk=new Stripe(('sk_test_'+randomBytes(18).toString('hex')));
const calls=[];
const deps={env,readPilotBinding:async b=>{calls.push('binding');assert.equal(b.accountId,pilot);return pilot;},
 makeStripe:key=>{assert.equal(key,env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_READ_KEY);
 return {accounts:{async retrieve(id){calls.push(id??'platform');
   return !id?{id:platform}:{id,type:'standard',country:'US',details_submitted:true,charges_enabled:true,payouts_enabled:true,
     capabilities:{card_payments:'active'},controller:{stripe_dashboard:{type:'full'},fees:{payer:'account'},losses:{payments:'stripe'}}};}},
   webhooks:sdk.webhooks};
 }};
function request(overrides={},tamper=false){
 const payload=JSON.stringify({id:'evt_fixture',livemode:true,account:pilot,type:'payment_intent.succeeded',
   data:{object:{object:'payment_intent',id:'pi_fixture',livemode:true}},...overrides});
 const signature=sdk.webhooks.generateTestHeaderString({payload,secret:env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_WEBHOOK_SECRET});
 return new Request(path,{method:'POST',headers:{'stripe-signature':signature},body:tamper?payload+' ':payload});
}
test('GET is limited to one consent binding and two Stripe reads',async()=>{
 calls.length=0;
 const req=new Request(path,{headers:{authorization:'Bearer '+env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_TOKEN}});
 assert.deepEqual(await (await verify(req,deps)).json(),{state:'seller_and_platform_verified_read_only'});
 assert.deepEqual(calls,['binding','platform',pilot]);
});
test('raw signature plus exact live connected seller is verified with no DB or Stripe account access',async()=>{
 calls.length=0;
 assert.equal((await verify(request(),deps)).status,200);
 assert.deepEqual(calls,[]);
 for(const req of [request({account:platform}),request({livemode:false}),request({},true),
   request({type:'payout.paid'}),request({data:{object:{object:'payment_intent',id:'pi_fixture',livemode:false}}})]){
   assert.equal((await verify(req,deps)).status,400);
 }
 assert.deepEqual(calls,[]);
});
test('paid worker, drain or incorrect branch/project/key/approved seller disables entire readiness path',async()=>{
 for(const changed of [{SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved'},{SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'live'},
   {SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'drain'},{VERCEL_ENV:'preview'},{NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'},
   {SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT:platform},{SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_READ_KEY:('rk_test_'+randomBytes(18).toString('hex'))}]){
   assert.equal((await verify(request(),{...deps,env:{...env,...changed}})).status,404);
 }
});


test('authentic account.updated shape can verify a no-charge delivery, with exact seller binding',async()=>{
  calls.length=0;
  const evt={type:'account.updated',data:{object:{object:'account',id:pilot}}};
  assert.deepEqual(await (await verify(request(evt),deps)).json(),{state:'seller_account_event_route_verified_read_only'});
  for(const record of [{...evt,account:platform},{...evt,livemode:false},
      {...evt,data:{object:{object:'account',id:platform}}},
      {...evt,data:{object:{object:'payment_intent',id:pilot}}}]){
    assert.equal((await verify(request(record),deps)).status,400);
  }
  assert.deepEqual(calls,[]);
});
