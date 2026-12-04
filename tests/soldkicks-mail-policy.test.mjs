import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mailAddress,mailCursor,mailCursorEncode,mailHandle,mailQuota,mailThreadId,preferredMailHandle,utcMailDay} from '../src/lib/soldkicks-mail-policy.ts';

test('addresses allow one recipient and reject malformed addresses and header injection',()=>{
  assert.equal(mailAddress('Customer <john+stock@EXAMPLE.com>'),'john+stock@example.com');
  for(const address of ['one@example.com,two@example.com','me@bad..example.com','me@-bad.test','me@localhost','me@example.com\r\nBcc:x@example.com','one..two@example.com','javascript:go@example.com']){
    assert.equal(mailAddress(address),null);
  }
});
test('handle and message ID validation preserve normalized identities safely',()=>{
  assert.equal(mailHandle(' John79 '),'john79');
  assert.equal(mailHandle('bad.handle'),null);
  assert.equal(mailHandle('123oops'),null);
  assert.equal(mailThreadId('<test@example.com>'),'<test@example.com>');
  assert.equal(mailThreadId('<test@example.com>\r\nBcc: test@example.com'),undefined);
});
test('mailbox cursor preserves submillisecond timestamps without accepting injected filters',()=>{
  const time='2026-12-04T04:00:01.123456+00:00',id='a2aaecd2-09f5-41ad-a496-c1d0f556000a';
  assert.deepEqual(mailCursor(mailCursorEncode(time,id)),{time,id});
  assert.equal(mailCursor(mailCursorEncode('2026-12-04T04:00:01.123Z),or(user_id.not.is.null',id)),null);
  assert.equal(mailCursor('!'),null);
  assert.match(utcMailDay(),/T00:00:00\.000Z$/);
});

test('prefers the normalized profile username only if address policy accepts it',async()=>{
  const tried=[];
  const available=async handle=>{tried.push(handle);return handle==='john79';};
  assert.equal(await preferredMailHandle(' John79 ',available),'john79');
  assert.equal(await preferredMailHandle('Support',available),null);
  assert.equal(await preferredMailHandle('retired23',available),null);
  assert.equal(await preferredMailHandle('old_user',available),null);
  assert.equal(await preferredMailHandle(null,available),null);
  assert.deepEqual(tried,['john79','support','retired23']);
});

test('available sends use the lower of member and shared daily headroom',()=>{
  assert.deepEqual(mailQuota(9,12),{remaining:1,remainingLimit:'personal'});
  assert.deepEqual(mailQuota(2,14),{remaining:1,remainingLimit:'shared'});
  assert.deepEqual(mailQuota(9,14),{remaining:1,remainingLimit:'both'});
  assert.deepEqual(mailQuota(2,15),{remaining:0,remainingLimit:'shared'});
  assert.deepEqual(mailQuota(0,0),{remaining:10,remainingLimit:'personal'});
});
