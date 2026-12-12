import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {studioDestination,studioLandingPath} from '../src/lib/studio-signin.ts';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('only a verified seller lands in the seller Studio',()=>{
  assert.equal(studioDestination('verified'),'/sell');
  for(const access of ['buyer','legacy','seller','admin',true,null,undefined,'https://example.com']){
    assert.equal(studioDestination(access),'/profile');
  }
});

test('password sign-in and active sign-up use the same Studio route',()=>{
  const login=source('src/app/login/LoginForm.tsx');
  assert.equal(studioLandingPath,'/auth/studio');
  assert.equal([...login.matchAll(/window\.location\.assign\(studioLandingPath\)/g)].length,2);
});

test('email recovery remains separate from ordinary email sign-in',()=>{
  const code=source('src/lib/auth-link-response.ts');
  assert.match(code,/if\(!recovery\) return authRedirect\(studioLandingPath,redirectOrigin\)/);
  assert.match(code,/return authRedirect\(recoveryPath,redirectOrigin\)/);
});

test('the landing route reads the verified session and does not accept a destination from input',()=>{
  const code=source('src/app/auth/studio/route.ts');
  assert.match(code,/client\.auth\.getUser\(\)/);
  assert.match(code,/sellerDashboardAccess\(client,data\.user\.id,false\)/);
  assert.doesNotMatch(code,/searchParams|user_metadata|admin\(|stripe\(/);
});
