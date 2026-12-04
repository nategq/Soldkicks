import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import test from 'node:test';
import {storefrontDropCronAuthorized,storefrontDropMessage,storefrontDropNotice,storefrontDropPath} from '../src/lib/storefront-drop-policy.ts';
import {marketplaceNoticeKey,renderMarketplaceNotice} from '../src/lib/marketplace-notification-policy.ts';

const listingId='10000000-0000-4000-8000-000000000001';
const sellerId='10000000-0000-4000-8000-000000000002';

test('scheduled drop worker HMAC is scoped, short-lived, and not reusable with the settlement endpoint',()=>{
  const secret='fixture-scheduled-drop-key'.repeat(2);
  const now=1796430000;
  const t=String(now);
  const signed=(value)=>createHmac('sha256',secret).update(value,'utf8').digest('hex');
  assert.equal(storefrontDropCronAuthorized(secret,t,signed('storefront-drops-v1:'+t),now),true);
  assert.equal(storefrontDropCronAuthorized(secret,t,signed('storefront-settlement-v1:'+t),now),false);
  assert.equal(storefrontDropCronAuthorized(secret,t,signed('storefront-drops-v1:'+t),now+61),false);
  assert.equal(storefrontDropCronAuthorized(secret,t,'fake',now),false);
  assert.equal(storefrontDropCronAuthorized(undefined,t,'fake',now),false);
});

test('one notice key per listing is pinned to its seller and renders the selected listing URL',()=>{
  const expected='Your sneakers are now live for bidding on SoldKicks!';
  assert.equal(storefrontDropMessage,expected);
  const notice=storefrontDropNotice(listingId,sellerId);
  assert.equal(notice.userId,sellerId);
  assert.equal(notice.eventId,listingId);
  assert.equal(notice.message,expected);
  assert.equal(storefrontDropPath(listingId,sellerId),'/sellers/'+sellerId+'?listing='+listingId);
  assert.throws(()=>storefrontDropPath('https://other.example',sellerId));
  assert.equal(marketplaceNoticeKey(notice),marketplaceNoticeKey(storefrontDropNotice(listingId,sellerId)));
  assert.notEqual(marketplaceNoticeKey(notice),marketplaceNoticeKey(storefrontDropNotice(sellerId,listingId)));
  const payload=renderMarketplaceNotice(notice);
  assert.ok(payload.text.includes(expected));
  assert.ok(payload.text.includes('https://soldkicks.com/sellers/'+sellerId+'?listing='+listingId));
});
