import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {auctionCheckoutUrl,readMultiSellerLivePanel,selectLiveAuctionSurface,multiSellerLiveWinnerEndpoint,readMultiSellerWinnerChallenge} from '../src/lib/soldkicks-multi-seller-live-panel-contract.mjs';

const roomId='eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
const roundId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const orderId='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const buyer={roomId,role:'buyer'};
const base={roomId,roundId,role:'buyer',state:'open',testMode:false,payments:true,canBid:true,
 readyToBid:true,nextCents:700,serverNow:'2026-12-09T03:00:00Z',endsAt:'2026-12-09T03:05:00Z'};

test('unknown or conflicting paid lanes never select legacy controls or another auction panel',()=>{
 assert.equal(selectLiveAuctionSurface({pilot:true,multi:true,preview:true}),'unavailable');
 assert.equal(selectLiveAuctionSurface({pilot:false,multi:null,preview:true}),'unavailable');
 assert.equal(selectLiveAuctionSurface({pilot:null,multi:false,preview:false}),'unavailable');
 assert.equal(selectLiveAuctionSurface({pilot:false,multi:true,preview:true}),'multi');
 assert.equal(selectLiveAuctionSurface({pilot:false,multi:false,preview:false}),'legacy');
});

test('paid browser view validates exact room, actor role, and mode, with no provider credential projection',()=>{
 const payload={...base,stripeAccount:'acct_private',clientSecret:'sensitive',customerId:'cus_private'};
 const view=readMultiSellerLivePanel(payload,buyer);
 assert.equal(view?.nextCents,700);
 assert.equal(view?.readyToBid,true);
 for(const key of ['stripeAccount','clientSecret','customerId'])assert.equal(key in view,false);
 for(const patch of [{testMode:true},{role:'seller'},{roomId:roundId},{roundId:null},{endsAt:'garbage'}])
   assert.equal(readMultiSellerLivePanel({...payload,...patch},buyer),null);
 assert.equal(readMultiSellerLivePanel({...payload,payments:false},buyer).readyToBid,false);
});

test('only an authenticated projected settling winner exposes same-round bank authentication, and only paid projects private order link',()=>{
 assert.equal(readMultiSellerLivePanel({...base,state:'settling'},buyer).winnerSeat,false);
 assert.equal(readMultiSellerLivePanel({...base,state:'settling',winnerSeat:true},buyer).winnerSeat,true);
 assert.equal(readMultiSellerLivePanel({...base,state:'open',winnerSeat:true},buyer).winnerSeat,false);
 assert.equal(readMultiSellerLivePanel({...base,state:'settling',orderId},buyer).orderId,null);
 assert.equal(readMultiSellerLivePanel({...base,state:'paid',orderId},buyer).orderId,orderId);
 assert.equal(readMultiSellerLivePanel({...base,state:'paid',orderId,role:'seller'},{...buyer,role:'seller'}).orderId,null);
 assert.equal(readMultiSellerLivePanel({...base,state:'paid',orderId:'../../admin'},buyer).orderId,null);
 assert.equal(multiSellerLiveWinnerEndpoint,'/api/live/direct-auction-multi-seller/winner-auth');
});

test('a card setup redirect can only target the official Stripe Checkout origin',()=>{
 assert.equal(auctionCheckoutUrl('https://checkout.stripe.com/c/pay/cs_example'),'https://checkout.stripe.com/c/pay/cs_example');
 for(const url of ['http://checkout.stripe.com/foo','https://checkout.stripe.com.evil.test/','https://login@checkout.stripe.com/','//checkout.stripe.com',''])
   assert.equal(auctionCheckoutUrl(url),null);
});

test('the exact production room mounts only the multi-seller panel and legacy writers fail closed',()=>{
 const load=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 assert.match(load('src/app/live/[streamId]/page.tsx'),/isCanonicalMultiSellerPaidAuctionRoom\(streamId\)/);
 assert.match(load('src/app/live/[streamId]/room.tsx'),/directAuctionPanel&&!liveMultiSeller&&auctionReadAvailable/);
 assert.match(load('src/app/live/[streamId]/MultiSellerAuctionPanel.tsx'),/send\(\{action:'start',roundId:liveRound\}\)/);
 assert.match(load('src/app/live/[streamId]/MultiSellerAuctionPanel.tsx'),/onClick=\{\(\)=>void send\(sameBid\)\}/);
 assert.match(load('src/app/api/rooms/route.ts'),/isCanonicalMultiSellerPaidAuctionRoom\(room.id\)!==false/);
 assert.match(load('src/app/api/bids/route.ts'),/isCanonicalMultiSellerPaidAuctionRoom\(roomId\)!==false/);
 assert.match(load('src/app/api/live/direct-auction-multi-seller/room/route.ts'),/hostedMultiSellerLiveBrowser\(\).handle\(request\)/);
});

test('independent Stripe verification only unlocks Studio, broadcasts, and in-hand queue, not legacy seller checkout',()=>{
 const load=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 assert.match(load('src/app/sell/studio/page.tsx'),/!seller.seller_verified&&seller.id===user.id&&await approvedMultiSellerCanHost\(user\)/);
 assert.match(load('src/app/sell/studio/studio.tsx'),/liveMultiSeller&&room.status==='live'&&<MultiSellerAuctionPanel/);
 assert.match(load('src/app/api/rooms/route.ts'),/independentCandidate=!publicHost&&!seller.seller_verified&&\(payload.action==='prepare'\|\|payload.action==='start'\)/);
 assert.match(load('src/app/api/listings/route.ts'),/\(pilotQueueOnly\|\|independentQueueOnly\)&&\(payload.listing_type!=='live_auction'\|\|payload.dropship\|\|payload.variants/);
 assert.doesNotMatch(load('src/app/api/listings/route.ts'),/seller_verified\s*:\s*true/);
 assert.match(load('src/app/sell/auction-onboarding/setup.tsx'),/live&&state==='stripe_ready'&&<Link[^>]+href="\/sell\/studio"/);
});

test('the multi-seller challenge accepts only exact live Stripe material',()=>{
 const challenge={state:'authentication_required',publishableKey:('pk_live_'+randomBytes(24).toString('hex')),
  clientSecret:'pi_Fixture0001_secret_Fixture0002',stripeAccount:'acct_Fixture0003'};
 assert.deepEqual(readMultiSellerWinnerChallenge(challenge),{
  publishableKey:challenge.publishableKey,clientSecret:challenge.clientSecret,stripeAccount:challenge.stripeAccount});
 assert.equal(readMultiSellerWinnerChallenge({...challenge,publishableKey:challenge.publishableKey.replace('live','test')}),null);
 assert.equal(readMultiSellerWinnerChallenge({...challenge,extra:true}),null);
 assert.equal(readMultiSellerWinnerChallenge({...challenge,state:'awaiting_confirmation'}),null);
});

test('seller can clear an expired preparation, but never cancel a countdown via that action',()=>{
 const actor={roomId,role:'seller'};
 const expired={...base,role:'seller',state:'closed',startsAt:null};
 assert.equal(readMultiSellerLivePanel(expired,actor).canCancel,true);
 assert.equal(readMultiSellerLivePanel({...expired,startsAt:'2026-12-09T03:00:00Z'},actor).canCancel,false);
});
