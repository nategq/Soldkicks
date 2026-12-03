import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRecoveryToken,validRecoveryToken,recoveryLifetime,validNewPassword} from '../src/lib/recovery-token.ts';

test('reset token is short-lived and bound to the verified account and auth session',()=>{
  const key='test-only-key';
  const token=makeRecoveryToken(key,'buyer','recovery-session',1000);
  assert.equal(validRecoveryToken(token,key,'buyer','recovery-session',1001),true);
  assert.equal(validRecoveryToken(token,key,'seller','recovery-session',1001),false);
  assert.equal(validRecoveryToken(token,key,'buyer','regular-session',1001),false);
  assert.equal(validRecoveryToken(token,'other-key','buyer','recovery-session',1001),false);
  assert.equal(validRecoveryToken(token,key,'buyer','recovery-session',1000+recoveryLifetime),false);
  assert.equal(validRecoveryToken(token+'x',key,'buyer','recovery-session',1001),false);
  assert.equal(validRecoveryToken(undefined,key,'buyer','recovery-session',1001),false);
});
test('reset validates confirmation and the password length limit',()=>{
  assert.equal(validNewPassword('new-password','new-password'),true);
  assert.equal(validNewPassword('tooShort','not-the-same'),false);
  assert.equal(validNewPassword('1234567','1234567'),false);
  assert.equal(validNewPassword('🔑'.repeat(20),'🔑'.repeat(20)),false);
});
