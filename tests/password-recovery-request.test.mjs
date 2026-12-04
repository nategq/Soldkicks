import assert from 'node:assert/strict';
import test from 'node:test';
import {recoveryNotice,recoveryPrivacyNotice,recoveryRetrySeconds} from '../src/lib/password-recovery-request.mjs';

test('does not reveal account existence or claim email delivery',()=>{
  assert.match(recoveryPrivacyNotice,/If that email is registered/);
  assert.match(recoveryPrivacyNotice,/Open the newest link/);
  assert.doesNotMatch(recoveryPrivacyNotice,/same browser/);
  for (const error of [null,undefined,{code:'user_not_found'},{status:429,code:'over_email_send_rate_limit'},
    {name:'AuthRetryableFetchError',status:503},{status:500,code:'unexpected_failure'}]){
    assert.equal(recoveryNotice(error),recoveryPrivacyNotice);
  }
});
test('shows a specific message only for connection-wide failures',()=>{
  assert.match(recoveryNotice({code:'over_request_rate_limit'}),/Too many reset requests/);
  assert.match(recoveryNotice({name:'AuthRetryableFetchError',status:0}),/Could not reach/);
  assert.equal(recoveryRetrySeconds,60);
});
