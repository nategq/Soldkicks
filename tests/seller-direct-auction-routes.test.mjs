import assert from 'node:assert/strict';
import test from 'node:test';
import Stripe from 'stripe';
import {handleDirectSandboxAuction,handleDirectSandboxAuctionWebhook} from '../src/lib/seller-direct-auction-routes.mjs';

const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-direct-connect-qa',VERCEL_URL:'soldkicks-test.vercel.app',
  STRIPE_MODE:'test',SOLDKICKS_CONNECT_DIRECT_SANDBOX:'enabled',SOLDKICKS_DIRECT_AUCTION_SANDBOX:'enabled',
  SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_test_abcdefgh12345678',SOLDKICKS_CONNECT_SANDBOX_SELLER:'acct_seller001',
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  SOLDKICKS_DIRECT_AUCTION_SANDBOX_WEBHOOK_SECRET:'whsec_abcdefgh12345678'};
const uuid='11111111-2222-4333-8444-555555555555';
const origin='https://'+env.VERCEL_URL;
function post(body,headers={},path=''){
  return new Request(origin+'/api/sandbox/direct-auction'+path,{method:'POST',headers:{origin,...headers},body:JSON.stringify(body)});
}
const never=()=>{throw new Error('Must not call user or repository');};

test('Sandbox auction is hidden from live mode, wrong branch and production Supabase before authentication',async()=>{
  for(const bad of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},
    {NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'}]){
    const res=await handleDirectSandboxAuction(post({}),{env:{...env,...bad},loadViewer:never});
    assert.equal(res.status,404);
  }
});
test('Sandbox route rejects other origins and requires a confirmed test viewer',async()=>{
  assert.equal((await handleDirectSandboxAuction(post({},{origin:'https://soldkicks.com'}),{env,loadViewer:never})).status,403);
  assert.equal((await handleDirectSandboxAuction(post({}),{env,loadViewer:async()=>({id:uuid})})).status,401);
});
test('Sandbox bid never accepts a client-supplied Stripe method',async()=>{
  const res=await handleDirectSandboxAuction(post({type:'bid',roundId:uuid,bidId:uuid,amountCents:1000,paymentMethodId:'pm_untrusted'}),
    {env,loadViewer:async()=>({id:uuid,email_confirmed_at:'2026-12-06'}),client:never});
  assert.equal(res.status,400);
});
test('Sandbox webhook rejects missing or wrong signature and authentic events for other sellers',async()=>{
  const sdk=new Stripe(env.SOLDKICKS_CONNECT_SANDBOX_KEY);
  const body={account:'acct_other123',livemode:false,type:'payment_intent.succeeded'};
  const signature=sdk.webhooks.generateTestHeaderString({payload:JSON.stringify(body),secret:env.SOLDKICKS_DIRECT_AUCTION_SANDBOX_WEBHOOK_SECRET});
  for(const headers of [{},{'stripe-signature':'invalid'},{'stripe-signature':signature}]){
    const res=await handleDirectSandboxAuctionWebhook(post(body,headers,'/webhook'),{env,Stripe,client:never});
    assert.equal(res.status,400);
  }
});
test('a replayed authentically signed winning event is acknowledged, without a second award',async()=>{
  const sdk=new Stripe(env.SOLDKICKS_CONNECT_SANDBOX_KEY);
  const account=env.SOLDKICKS_CONNECT_SANDBOX_SELLER;
  const metadata={sk_scope:'soldkicks_direct_auction_sandbox_v1',sk_bid:uuid,sk_auction:uuid};
  const bid={id:uuid,auctionId:uuid,bidderId:uuid,amountCents:1500,stripeCustomerId:'cus_Buyer001',
    paymentMethodId:'pm_Buyer001',sellerAccountId:account,intentId:'pi_Auction001',livemode:false,isOfficial:false,currency:'usd'};
  const body={id:'evt_Fixture001',account,livemode:false,type:'payment_intent.succeeded',data:{object:{id:bid.intentId,metadata}}};
  const headers={'stripe-signature':sdk.webhooks.generateTestHeaderString({payload:JSON.stringify(body),secret:env.SOLDKICKS_DIRECT_AUCTION_SANDBOX_WEBHOOK_SECRET})};
  class StagedStripe {
    webhooks=sdk.webhooks;
    paymentIntents={retrieve:async(id,_params,options)=>{
      assert.equal(options.stripeAccount,account);
      return {id,status:'succeeded',metadata,currency:'usd',livemode:false,customer:bid.stripeCustomerId,
        payment_method:bid.paymentMethodId,capture_method:'manual',application_fee_amount:105,
        amount:1500,amount_received:1500,amount_capturable:0};
    }};
  }
  let changes=0;
  const client=()=>({rpc:async(_fn,{op,arg})=>{
    assert.equal(arg.intentId,bid.intentId);
    if(op==='claim_event')return {data:{bid,lease:uuid,lockedWinnerBidId:uuid}};
    assert.equal(op,'settle');
    assert.equal(arg.lease,uuid);
    assert.equal(arg.status,'paid');
    if(changes)return {data:'duplicate'};
    changes++;
    return {data:true};
  }});
  for(const state of ['paid','duplicate']){
    const res=await handleDirectSandboxAuctionWebhook(post(body,headers,'/webhook'),{env,Stripe:StagedStripe,client});
    assert.equal(res.status,200);
    assert.deepEqual(await res.json(),{received:true,state});
  }
  assert.equal(changes,1);
});
