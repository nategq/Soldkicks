import assert from 'node:assert/strict';
import test from 'node:test';
import {emailLink,validEmailLink,emailRequesterKey} from '../src/lib/dropwatch-email.ts';
test('links are expiring, action-bound and do not reveal the email or ZIP',()=>{
  process.env.DROPWATCH_EMAIL_SECRET='fixture-key-not-production-123456789';
  const id='d3ac0acc-336a-45f8-b050-6d5e43db5f4b';
  const issued=1780000000;
  const url=new URL(emailLink('confirm',id,issued));
  const token=url.searchParams.get('token');
  assert.equal(url.origin,'https://soldkicks.com');
  assert.equal(validEmailLink('confirm',id,token,issued+2),true);
  assert.equal(validEmailLink('confirm',id,token,issued+86401),false);
  assert.equal(validEmailLink('unsubscribe',id,token),false);
  assert.equal(validEmailLink('unsubscribe',id,new URL(emailLink('unsubscribe',id)).searchParams.get('token')),true);
  assert.match(emailRequesterKey('203.0.113.10'),/^[a-f0-9]{64}$/);
});
