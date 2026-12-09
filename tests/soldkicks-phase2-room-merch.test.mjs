import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {checkoutRoute} from '../src/lib/official-checkout-policy.ts';

const fixed={is_official:false,listing_type:'buy_now'};
test('independent pinned checkout remains test-only; enabling room merchandise cannot open live checkout',()=>{
  assert.equal(checkoutRoute({VERCEL_ENV:'production',STRIPE_MODE:'test',SOLDKICKS_LIVE_ROOM_MERCH:'enabled'},fixed),'preview');
  assert.equal(checkoutRoute({VERCEL_ENV:'preview',STRIPE_MODE:'live',SOLDKICKS_LIVE_ROOM_MERCH:'enabled'},fixed),'preview');
  assert.equal(checkoutRoute({VERCEL_ENV:'preview',STRIPE_MODE:'test',SOLDKICKS_LIVE_ROOM_MERCH:'enabled'},fixed),'configured');
  assert.equal(checkoutRoute({VERCEL_ENV:'production',STRIPE_MODE:'test',OFFICIAL_LIVE_CHECKOUT_ENABLED:'true'},{
    ...fixed,is_official:true,
  },'never-a-room-transaction'),'unavailable');
});

test('both live views mount the room merch panels behind server-side opt-in without wiring auction bids to checkout',()=>{
  const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
  assert.match(source('src/app/live/[streamId]/page.tsx'),/SOLDKICKS_LIVE_ROOM_MERCH==='enabled'/);
  assert.match(source('src/app/sell/studio/page.tsx'),/SOLDKICKS_LIVE_ROOM_MERCH==='enabled'/);
  assert.match(source('src/app/live/[streamId]/room.tsx'),/liveMerch&&room.status==='live'&&<LiveRoomMerchViewer/);
  assert.match(source('src/app/sell/studio/studio.tsx'),/liveMerch&&room&&room.status!=='ended'&&<LiveRoomMerchHost/);
  const card=source('src/components/LiveRoomMerch.tsx');
  assert.match(card,/send\('checkout',\{listingId:featured.id\}\)/);
  assert.match(card,/stripeHostedTestCheckoutUrl\(answer.url\)/);
  assert.doesNotMatch(card,/send\('bids'/);
  assert.match(source('src/app/api/rooms/merch/route.ts'),/p_host:seller.id/);
});
