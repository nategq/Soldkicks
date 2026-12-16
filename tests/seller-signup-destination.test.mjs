import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {sellerSignupDestination} from '../src/lib/seller-entry.mjs';

const user={id:'test-seller',email_confirmed_at:'2026-12-16T00:00:00Z',user_metadata:{signup_intent:'seller'}};

test('verified public seller signup restores a fixed seller-profile destination without a cookie',()=>{
  assert.equal(sellerSignupDestination('signup',user,{id:user.id}),'/profile?view=seller');
  for(const [flow,verified,session] of [
    ['magiclink',user,{id:user.id}],['recovery',user,{id:user.id}],['invite',user,{id:user.id}],
    ['signup',null,{id:user.id}],['signup',user,{id:'other-user'}],
    ['signup',{...user,email_confirmed_at:null},{id:user.id}],
    ['signup',{...user,is_anonymous:true},{id:user.id}],
    ['signup',{...user,user_metadata:{signup_intent:'buyer'}},{id:user.id}],
    ['signup',{...user,user_metadata:{signup_intent:'https://other.example/'}},{id:user.id}],
  ])assert.equal(sellerSignupDestination(flow,verified,session),null);
});

test('verified OTP signup falls back to profile only after ordinary seller redirect resolution',()=>{
  const route=readFileSync(new URL('../src/app/auth/email/route.ts',import.meta.url),'utf8');
  assert.match(route,/await auth.verifyOtp[\s\S]+if\(error\|\|!data.session\) return authRedirect\(failure\)[\s\S]+if\(destination\)return authRedirect\(destination\)[\s\S]+sellerSignupDestination\(type,data.user,data.session.user\)[\s\S]+if\(sellerDestination\)return authRedirect\(sellerDestination\)/);
});
