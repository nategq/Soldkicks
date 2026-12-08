import assert from 'node:assert/strict';
import test from 'node:test';
import {readAuctionPreviewScope} from '../src/lib/soldkicks-direct-auction-preview-scope.mjs';
import {readHostedAuctionPreviewReceipt} from '../src/lib/soldkicks-direct-auction-preview-receipt.mjs';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-dormant-auction-timer-settlement',
 VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),VERCEL_URL:'soldkicks-example12-extra-a4a9.vercel.app',
 NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',STRIPE_MODE:'test',
 SOLDKICKS_DIRECT_AUCTION_HOSTED_QA:'enabled',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY:'rk_test_'+'R'.repeat(20)};
const scope=readAuctionPreviewScope(env);
const buyer=scope.buyerIds[0],loser=scope.buyerIds[1];
const id=i=>'00000000-0000-4000-8000-00000000000'+i;
const receipt='https://pay.stripe.com/receipts/payment/MockOnly';
const row={roomId:id(1),roundId:id(2),claimKey:id(3),buyerId:buyer,sellerAccount:scope.sellerAccountId,
 livemode:false,grossCents:2200,feeCents:154,intentId:'pi_Exact'};
const req=(suffix='')=>new Request(scope.origin+'/api/live/direct-auction/receipt?roomId='+id(1)+'&roundId='+id(2)+suffix);
function fixture(who=buyer,providermode=false){
  let touched=0;
  const d={env,viewVerifiedSession:async()=>({id:who,emailVerified:true}),
    rpc:async(name,a)=>name==='soldkicks_auction_preview_assert_scope'?{state:'sandbox_verified',databaseRef:'uorfkmptxsgwdkezacyc'}:
      name==='soldkicks_auction_preview_read_buyer_receipt_order'&&a.p_room===id(1)&&a.p_round===id(2)&&a.p_buyer===buyer?id(4):
      name==='soldkicks_auction_preview_buyer_receipt_evidence'&&a.p_order===id(4)&&a.p_buyer===buyer?row:null,
    makeStripe(){
      touched++;
      return {accounts:{retrieve:async()=>({id:scope.platformAccountId})},paymentIntents:{async retrieve(intent,_params,opts){
        assert.equal(intent,row.intentId);assert.equal(opts.stripeAccount,scope.sellerAccountId);
        return {id:intent,livemode:providermode,status:'succeeded',amount:2200,amount_received:2200,currency:'usd',
          application_fee_amount:154,metadata:{soldkicks_auction_round:row.roundId,soldkicks_auction_claim:row.claimKey},
          latest_charge:{object:'charge',payment_intent:intent,livemode:providermode,paid:true,captured:true,
            status:'succeeded',currency:'usd',amount_captured:2200,receipt_url:receipt}};
      }}};
    }
  };
  return {d,touched:()=>touched};
}
test('only the winning authenticated buyer receives verified test receipt private redirect',async()=>{
  const x=fixture();
  const response=await readHostedAuctionPreviewReceipt(req(),x.d);
  assert.equal(response.status,303);assert.equal(response.headers.get('location'),receipt);
  assert.equal(response.headers.get('referrer-policy'),'no-referrer');
  const l=fixture(loser);
  assert.equal((await readHostedAuctionPreviewReceipt(req(),l.d)).status,404);
  assert.equal(l.touched(),0);
});
test('wrong mode, selector override, and production cannot return a payment receipt',async()=>{
  const x=fixture(buyer,true);
  assert.equal((await readHostedAuctionPreviewReceipt(req(),x.d)).status,404);
  const l=fixture();
  assert.equal((await readHostedAuctionPreviewReceipt(req('&buyerId='+loser),l.d)).status,404);
  assert.equal((await readHostedAuctionPreviewReceipt(req(),{...l.d,env:{...env,VERCEL_ENV:'production'}})).status,404);
  assert.equal(l.touched(),0);
});
