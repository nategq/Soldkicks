import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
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

test('the installed Supabase SDK distinguishes a recovery PKCE exchange from sign-in',async()=>{
  const email='reset-fixture@example.invalid';
  const id='4546a29a-cf73-4c8b-86f3-d6928e278841';
  const user={id,email,app_metadata:{},user_metadata:{},aud:'authenticated',created_at:'2026-01-01T00:00:00Z'};
  const authToken=[{alg:'HS256',typ:'JWT'},{sub:id,exp:Math.floor(Date.now()/1000)+3600}].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.')+'.Zml4dHVyZQ';
  const storage=new Map();
  const calls=[];
  const client=createClient('https://fixture.supabase.co','non-secret-fixture-key',{
    auth:{flowType:'pkce',detectSessionInUrl:false,autoRefreshToken:false,persistSession:true,storageKey:'recovery-fixture',
      storage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)}},
    global:{fetch:async(input,init)=>{
      const url=new URL(String(input));
      calls.push(url.pathname);
      const body=JSON.parse(init.body??'{}');
      if(url.pathname.endsWith('/recover')||url.pathname.endsWith('/otp')){
        assert.equal(body.email,email);
        assert.ok(body.code_challenge);
        return Response.json({});
      }
      assert.equal(url.searchParams.get('grant_type'),'pkce');
      assert.equal(body.auth_code,'signed-fixture-code');
      assert.ok(body.code_verifier);
      return Response.json({access_token:authToken,refresh_token:'test-refresh',expires_in:3600,token_type:'bearer',user});
    }},
  });
  assert.equal((await client.auth.resetPasswordForEmail(email,{redirectTo:'https://soldkicks.com/auth/callback'})).error,null);
  const reset=await client.auth.exchangeCodeForSession('signed-fixture-code');
  assert.equal(reset.error,null);
  assert.equal(reset.data.redirectType,'recovery');
  assert.equal((await client.auth.signInWithOtp({email,options:{shouldCreateUser:false}})).error,null);
  const login=await client.auth.exchangeCodeForSession('signed-fixture-code');
  assert.equal(login.error,null);
  assert.equal(login.data.redirectType,null);
  assert.deepEqual(calls,['/auth/v1/recover','/auth/v1/token','/auth/v1/otp','/auth/v1/token']);
});
