import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {inviteSessionMatches,privateSellerSetupDestination} from '../src/lib/seller-invite-landing.mjs';

const admin={id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',email:'owner@example.test',email_confirmed_at:'2026-01-01'};
const seller={id:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',email:'seller@example.test',email_confirmed_at:'2026-01-01'};
const env={VERCEL_ENV:'production',NEXT_PUBLIC_APP_URL:'https://soldkicks.com',
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',ADMIN_EMAIL:' SELLER@example.test ',SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:admin.id,
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE:seller.id};
const ready={...env, STRIPE_MODE:'test',SOLDKICKS_LIVE_DIRECT_ONBOARDING_PILOT:'enabled',
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY:'rk_live_'+randomBytes(16).toString('hex')};
const file=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('redeemed invite cannot inherit the stale administrator cookie',()=>{
  const session={user:seller};
  assert.equal(inviteSessionMatches(session,seller,seller),true);
  for(const cookieUser of [null,undefined,admin])assert.equal(inviteSessionMatches(session,seller,cookieUser),false);
  assert.equal(inviteSessionMatches({user:admin},seller,seller),false);
  assert.equal(inviteSessionMatches(session,{...seller,email_confirmed_at:null},seller),false);
});

test('verified intended seller lands at setup or pilot without activating any flags',()=>{
  assert.equal(privateSellerSetupDestination(env,seller),'/profile?view=seller');
  assert.equal(privateSellerSetupDestination(ready,seller),'/profile/stripe-seller-pilot');
  assert.equal(privateSellerSetupDestination(env,{...seller,email_confirmed_at:null}),null);
  assert.equal(privateSellerSetupDestination(env,{...seller,id:admin.id}),null);
  assert.equal(privateSellerSetupDestination({...env,SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE:admin.id},admin),null);
  assert.equal(privateSellerSetupDestination({...env,SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:''},seller),null);
  assert.equal(privateSellerSetupDestination({...env,VERCEL_ENV:'preview'},seller),null);
  assert.equal(privateSellerSetupDestination({...env,NEXT_PUBLIC_APP_URL:'https://example.test'},seller),null);
  assert.equal(privateSellerSetupDestination({...env,NEXT_PUBLIC_SUPABASE_URL:'https://example.test'},seller),null);
});

test('GET does not redeem; POST verifies invite then compares fresh authenticated identity',()=>{
  const [landing,form]=file('src/app/auth/email/route.ts').split('export async function POST');
  assert.doesNotMatch(landing,/verifyOtp|setSession/);
  assert.match(landing,/location\.hash[\s\S]*history\.replaceState/);
  assert.match(form,/auth\.verifyOtp\(\{type,token_hash:tokenHash\}\)[\s\S]*if\(type==='invite'\)[\s\S]*await auth\.getUser\(\)[\s\S]*inviteSessionMatches\(data\.session,data\.user,current\.user\)/);
  assert.match(form,/finishEmailLink\(auth,data\.session,data\.user,type==='recovery',redirectOrigin\)/);
  assert.match(file('src/proxy.ts'),/auth\/callback\|auth\/email/);
  assert.match(file('src/app/auth/studio/route.ts'),/privateSellerSetupDestination\(process\.env,data\.user\)/);
});

test('Supabase SSR replaces the existing cookie with the freshly invited identity',async()=>{
  const {createServerClient}=await import('@supabase/ssr');
  const expiresAt=Math.floor(Date.now()/1000)+3600;
  const token=(user)=>['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({
    sub:user.id,exp:expiresAt,role:'authenticated',
  })).toString('base64url'),'fixture'].join('.');
  const providerUser=(who)=>({...who,aud:'authenticated',role:'authenticated',
    app_metadata:{},user_metadata:{},created_at:'2026-01-01'});
  const a=providerUser(admin),s=providerUser(seller);
  const response=(who)=>Response.json({user:who,access_token:token(who),
    refresh_token:'mock-refresh-'+who.id,token_type:'bearer',expires_in:3600});
  const calls=[];
  const fetch=async(url,request)=>{
    const path=new URL(url).pathname;
    const authorization=new Headers(request.headers).get('authorization');
    calls.push([path,authorization]);
    if(path==='/auth/v1/token')return response(a);
    if(path==='/auth/v1/verify'){
      assert.equal(JSON.parse(request.body).type,'invite');
      return response(s);
    }
    assert.equal(path,'/auth/v1/user');
    if(authorization==='Bearer '+token(s))return Response.json(s);
    if(authorization==='Bearer '+token(a))return Response.json(a);
    return Response.json({message:'Missing authenticated fixture',code:'bad_jwt'},{status:401});
  };
  const jar=new Map();
  const client=()=>createServerClient('https://fixture.supabase.test','public-fixture',{
    global:{fetch},cookies:{getAll:()=>Array.from(jar,([name,value])=>({name,value})),
      setAll:values=>{for(const {name,value} of values){if(value)jar.set(name,value);else jar.delete(name);}}},
  });
  assert.equal((await client().auth.signInWithPassword({email:a.email,password:'fixture'})).error,null);
  const auth=client().auth;
  assert.equal((await auth.getUser()).data.user?.id,a.id);
  const {data,error}=await auth.verifyOtp({type:'invite',token_hash:'a'.repeat(56)});
  assert.equal(error,null);
  assert.equal(inviteSessionMatches(data.session,data.user,(await auth.getUser()).data.user),true);
  assert.equal((await client().auth.getUser()).data.user?.id,s.id);
  assert.deepEqual(calls.map(([path])=>path),
    ['/auth/v1/token','/auth/v1/user','/auth/v1/verify','/auth/v1/user','/auth/v1/user']);
});
