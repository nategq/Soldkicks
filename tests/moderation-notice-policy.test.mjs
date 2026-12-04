import assert from 'node:assert/strict';
import test from 'node:test';
import {moderationMarketplaceEmail,moderationNoticeCopy,restrictionDurations} from '../src/lib/moderation-notice-policy.ts';
import {renderMarketplaceNotice,marketplaceNoticeKey} from '../src/lib/marketplace-notification-policy.ts';

const item={audit_id:'ab000000-1111-4111-8111-000000000001',user_id:'cd000000-1111-4111-8111-000000000001',
  kind:'hide_listing',reason:'Non-sneaker: <img src=x onerror=alert(1)>',restriction:null,duration:null,expires_at:null};

test('moderation notices share private reason in app and safely escaped email',()=>{
  const message=moderationNoticeCopy(item);
  const notice=moderationMarketplaceEmail(item);
  const rendered=renderMarketplaceNotice(notice);
  assert.match(message.message,/may violate the SoldKicks Terms/);
  assert.ok(rendered.text.includes(item.reason));
  assert.ok(rendered.html.includes('&lt;img'));
  assert.ok(!rendered.html.includes(item.reason));
  assert.ok(rendered.text.includes('https://soldkicks.com/profile?view=notices'));
  assert.equal(marketplaceNoticeKey(notice),marketplaceNoticeKey(moderationMarketplaceEmail(item)));
  assert.notEqual(marketplaceNoticeKey(notice),marketplaceNoticeKey(moderationMarketplaceEmail({...item,kind:'force_end'})));
});

test('restriction notices name the scope, approved duration and exact expiry',()=>{
  assert.equal(restrictionDurations.length,6);
  const row={...item,kind:'set_timed_restriction',reason:'Test reason',restriction:'account',duration:'1h',expires_at:'2026-12-05T00:00:00Z'};
  assert.match(moderationNoticeCopy(row).message,/Full Site Ban\. Duration: 1 Hour\..*00:00:00 GMT.*Test reason/);
  assert.doesNotMatch(moderationNoticeCopy({...row,duration:'permanent',expires_at:null}).message,/Until/);
});
