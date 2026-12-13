import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ordinarySellerReturnPath,ordinarySellerSignIn,ordinarySellerSignUp} from '../src/lib/ordinary-seller-signin.ts';
const src=rel=>readFileSync(new URL(rel,import.meta.url),'utf8');

test('Buy Now sign-in accepts only a fixed internal seller return',()=>{
  assert.equal(ordinarySellerSignIn,'/login?entry=buy-now-seller');
  assert.equal(ordinarySellerSignUp,'/login?entry=buy-now-seller&signup=1');
  assert.equal(ordinarySellerReturnPath('buy-now-seller'),'/sell/ordinary');
  for (const value of [null,undefined,'https://example.com','//example.com','/sell/ordinary',['buy-now-seller'],'BUY-NOW-SELLER'])
    assert.equal(ordinarySellerReturnPath(value),null);
});

test('seller page only resumes when the existing role config is active; email URLs unchanged',()=>{
  assert.match(src('../src/app/sell/ordinary/page.tsx'),/ordinaryConfig\(\);\}catch\{notFound\(\);\}[\s\S]+redirect\(ordinarySellerSignIn\)/);
  assert.match(src('../src/app/login/page.tsx'),/ordinarySellerReturnPath\(params.entry\)&&ordinarySettings\(\)/);
  assert.match(src('../src/app/login/page.tsx'),/buyNowSellerEntry&&params.signup==='1'&&!hasLinkError&&!resetDone/);
  const form=src('../src/app/login/LoginForm.tsx');
  assert.match(form,/await signInWithReporting\(email,password\);[\s\S]+window.location.assign\(landing\)/);
  assert.match(form,/const emailRedirectTo=window.location.origin\+'\/auth\/callback'/);
  assert.match(form,/shouldCreateUser:false/);
  assert.match(form,/startRecovery\?'recovery':startSellerSignUp\?'signup':'login'/);
  assert.match(form,/href=\{ordinarySellerSignUp\}>Create an account to sell/);
});
