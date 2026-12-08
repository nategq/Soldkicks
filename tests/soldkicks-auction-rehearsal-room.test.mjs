import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readAuctionPreviewScope} from '../src/lib/soldkicks-direct-auction-preview-scope.mjs';
import {rehearsalRoomDecision} from '../src/lib/soldkicks-auction-rehearsal-access.mjs';
import {isPrivateRehearsalRoom,rehearsalRoomId,rehearsalLotId,rehearsalHostBody} from '../src/lib/soldkicks-auction-rehearsal-room.mjs';

const scope=readAuctionPreviewScope({VERCEL_ENV:'preview',VERCEL_URL:'soldkicks-ab1234cd-extra-a4a9.vercel.app',
  VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),VERCEL_GIT_COMMIT_REF:'soldkicks-dormant-auction-timer-settlement',
  STRIPE_MODE:'test',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  SOLDKICKS_DIRECT_AUCTION_HOSTED_QA:'enabled',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY:'rk_test_SYNTHETICSYNTHETIC'});
const decide=(id,opts={})=>rehearsalRoomDecision({scope,roomId:rehearsalRoomId,user:{id,
  email_confirmed_at:'2026-12-08T00:00:00Z'},...opts});

test('only the attested Preview scope and verified signed roster may open the private fixture',()=>{
  assert.deepEqual(decide(scope.hostId),{role:'host',actorId:scope.hostId,action:'status'});
  for(const buyerId of scope.buyerIds)
    assert.deepEqual(decide(buyerId),{role:'viewer',actorId:buyerId,action:'view'});
  assert.equal(decide(scope.hostId,{scope:{...scope}}),null);
  assert.equal(decide(scope.hostId,{scope:null}),null);
  assert.equal(decide(scope.hostId,{user:{id:scope.hostId,email_confirmed_at:null}}),null);
  assert.equal(decide(scope.hostId,{user:{id:scope.hostId,email_confirmed_at:'verified',is_anonymous:true}}),null);
  assert.equal(decide(rehearsalLotId),null);
  assert.equal(decide(scope.hostId,{roomId:rehearsalLotId}),null);
  assert.equal(isPrivateRehearsalRoom(rehearsalRoomId.toUpperCase()),true);
});
test('fixture forms dispatch only exact test room, test lot, and integer bounded price',()=>{
  assert.deepEqual(rehearsalHostBody('open_broadcast'),{action:'open_broadcast',roomId:rehearsalRoomId});
  assert.deepEqual(rehearsalHostBody('prepare','10.25'),{action:'prepare',roomId:rehearsalRoomId,
    listingId:rehearsalLotId,openingBidCents:1025});
  for(const amount of ['4.99','1e4','10000.01','9.999','NaN',''])assert.equal(rehearsalHostBody('prepare',amount),null);
  assert.equal(rehearsalHostBody('start','5.00'),null);
});
test('same callback route fences the reserved fixture before historical room reads',()=>{
  const source=readFileSync(new URL('../src/app/live/[streamId]/page.tsx',import.meta.url),'utf-8');
  assert.ok(source.indexOf('if(isPrivateRehearsalRoom')<source.indexOf(".from('live_streams')"));
  assert.match(source,/if\(!readAuctionPreviewScope\(\)\)notFound\(\)/);
  assert.match(source,/hostedPrivateAuctionRehearsalRole\(streamId,await viewer\(\)\)/);
  assert.match(source,/if\(!role\)notFound\(\)/);
});
