import assert from 'node:assert/strict';
import {test} from 'node:test';
import {liveAuctionVerificationRoomId, readLiveAuctionVerification} from '../src/lib/soldkicks-live-auction-browser-verification.mjs';
import {multiSellerLiveRoomEndpoint, readMultiSellerLivePanel} from '../src/lib/soldkicks-multi-seller-live-panel-contract.mjs';

const origin = 'https://soldkicks.com';
const roomId = liveAuctionVerificationRoomId;
const owner = {id: '00000000-0000-4000-8000-000000000001', email: 'owner@example.test',
  email_confirmed_at: '2026-12-09T00:00:00Z', is_anonymous: false};
const env = {VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40), NEXT_PUBLIC_APP_URL: origin,
  NEXT_PUBLIC_SUPABASE_URL: 'https://aloahvgxogdhyflipppr.supabase.co', SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID: owner.id};
const roomUrl = origin + multiSellerLiveRoomEndpoint + '?roomId=' + roomId + '&verificationSeat=';

test('the pinned owner can render both production panels before public activation', async () => {
  for (const role of ['buyer', 'seller']) {
    const response = await readLiveAuctionVerification(new Request(roomUrl + role), {env, viewer: async () => owner});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
    const projection = await response.json();
    assert.equal(readMultiSellerLivePanel(projection, {roomId, role}), null);
    assert.equal(readMultiSellerLivePanel({...projection, payments: true}, {roomId, role, verification: true}), null);
    const view = readMultiSellerLivePanel(projection, {roomId, role, verification: true});
    assert.equal(view?.state, 'preparing');
    assert.equal(view?.payments, false);
    assert.equal(view?.canBid, false);
    assert.equal(view?.canCancel, false);
    assert.equal(view?.winnerSeat, false);
    assert.equal(view?.orderId, null);
  }
});

test('verification requires a confirmed, non-guest owner on the canonical deployment', async () => {
  for (const [actor, mode] of [[null, env], [{...owner, is_anonymous: true}, env],
    [{...owner, id: roomId}, env], [{...owner, email_confirmed_at: null}, env],
    [owner, {...env, VERCEL_ENV: 'preview'}], [owner, {...env, VERCEL_GIT_COMMIT_SHA: undefined}]]) {
    const response = await readLiveAuctionVerification(new Request(roomUrl + 'buyer'), {env: mode, viewer: async () => actor});
    assert.equal(response.status, 404);
  }
});

test('the verification mapping accepts only the exact read-only request', async () => {
  for (const request of [new Request(roomUrl + 'buyer', {method: 'POST'}), new Request(roomUrl + 'invalid'),
    new Request(roomUrl + 'buyer&verificationSeat=seller'), new Request(roomUrl + 'buyer&roomId=' + roomId),
    new Request(roomUrl.replace(origin, 'https://other.vercel.app') + 'buyer'),
    new Request(roomUrl + 'buyer', {headers: {origin: 'https://other.invalid', 'sec-fetch-site': 'cross-site'}})]) {
    const response = await readLiveAuctionVerification(request, {env, viewer: async () => assert.fail('Invalid request reached auth')});
    assert.equal(response.status, 404);
  }
});
