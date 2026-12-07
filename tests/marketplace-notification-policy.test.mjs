import assert from 'node:assert/strict';
import {createHash} from "node:crypto";
import {test} from 'node:test';
import {marketplaceNoticeKey,orderNoticeEligible,renderMarketplaceNotice} from '../src/lib/marketplace-notification-policy.ts';

const payload={
  userId:'3b65cbc2-2930-4b92-8f97-ca0dc89f28ed',kind:'buyer-order-paid',eventId:'evt_test_email_42',
  subject:'✅ Order confirmed',title:'Paid & confirmed',message:'Less than < 24 hours.',href:'/profile?view=purchases#purchases',cta:'View receipt',
};
test('branded transactional mail has text, escaped HTML, and a first-party CTA',()=>{
  const mail=renderMarketplaceNotice(payload);
  assert.equal(mail.subject,payload.subject);
  assert.match(mail.html,/https:\/\/soldkicks\.com\/soldkicks-email-logo\.png/);
  assert.match(mail.html,/Paid &amp; confirmed/);
  assert.match(mail.html,/Less than &lt; 24 hours/);
  assert.match(mail.html,/https:\/\/soldkicks\.com\/profile\?view=purchases#purchases/);
  assert.match(mail.text,/Less than < 24 hours/);
});
test('transactional mail rejects off-platform links and subject injection',()=>{
  for(const href of ['https://elsewhere.test','//elsewhere.test','/\\elsewhere.test','/%2felsewhere.test','/orders/%0d']) {
    assert.equal(renderMarketplaceNotice({...payload,href}),null,href);
  }
  assert.equal(renderMarketplaceNotice({...payload,subject:'Paid\r\nBcc: another@example.test'}),null);
  assert.equal(renderMarketplaceNotice({...payload,secondaryHref:'https://elsewhere.test',secondaryCta:'Go'}),null);
});
test('logical keys are stable and distinct across recipient/event/category',()=>{
  const key=marketplaceNoticeKey(payload);
  assert.match(key,/^[0-9a-f]{64}$/);
  assert.equal(marketplaceNoticeKey({...payload,subject:'Different title'}),key);
  assert.notEqual(marketplaceNoticeKey({...payload,kind:'seller-new-sale'}),key);
  assert.notEqual(marketplaceNoticeKey({...payload,eventId:'evt_another'}),key);
  assert.equal(marketplaceNoticeKey({...payload,userId:'not-an-account-id'}),null);
});
test('test and unlinked checkouts never trigger a live order notification',()=>{
  const current={payment_livemode:true,stripe_session_id:'cs_live_example',status:'awaiting_shipment'};
  assert.equal(orderNoticeEligible(current,'purchase'),true);
  assert.equal(orderNoticeEligible(current,'shipping'),false);
  assert.equal(orderNoticeEligible({...current,status:'shipped'},'shipping'),true);
  assert.equal(orderNoticeEligible({...current,payment_livemode:false},'purchase'),false);
  assert.equal(orderNoticeEligible({...current,stripe_session_id:'cs_test_example'},'purchase'),false);
  assert.equal(orderNoticeEligible({...current,status:'pending'},'purchase'),false);
});

test('the branded paid-order reference payload remains byte-for-byte unchanged',()=>{
  const order={...payload,subject:'✅ SoldKicks order confirmed and payment received',
    title:'Order confirmed. Payment received.',
    message:'We received your payment of $13.00. You can view the order and your payment receipt from your SoldKicks purchases.',
    cta:'View order and receipt'};
  const mail=renderMarketplaceNotice(order);
  const fingerprint=createHash('sha256').update(JSON.stringify(mail)).digest('hex');
  assert.equal(fingerprint,'58a829365b61e76014dbb96e15707279aaf84244037861bbef5fb88a6bbeebdb');
  assert.doesNotMatch(JSON.stringify(mail),/SANDBOX QA|Private test|vercel\.app/i);
});
