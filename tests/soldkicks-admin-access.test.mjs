import assert from 'node:assert/strict';
import test from 'node:test';
import {hasSoldKicksAdminAccess,pinnedSoldKicksProductionAdmin,soldKicksAdminEmail} from '../src/lib/soldkicks-admin-access.mjs';

const owner={id:'aa000000-1111-4111-8111-000000000001',email:'Owner@example.test',email_confirmed_at:'2026-01-01'};
const seller={...owner,id:'cc000000-1111-4111-8111-000000000003',email:'seller@example.test'};
const live={VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',NEXT_PUBLIC_APP_URL:'https://soldkicks.com',
  SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:owner.id,ADMIN_EMAIL:seller.email};

test('live SoldKicks admin is proven by exact confirmed owner UUID and never by the configured email',()=>{
  assert.equal(pinnedSoldKicksProductionAdmin(live),owner.id);
  assert.equal(hasSoldKicksAdminAccess(owner,live),true);
  assert.equal(soldKicksAdminEmail(owner,live),'owner@example.test');
  for(const actor of [seller,{...seller,email:owner.email},{...seller,seller_verified:true,app_metadata:{role:'admin'}},{...owner,email_confirmed_at:null},null])
    assert.equal(hasSoldKicksAdminAccess(actor,live),false);
});

test('missing, invalid and off-scope pin fails closed even when legacy admin email matches',()=>{
  for(const off of [{SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:undefined},{SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:'bad'},
    {NEXT_PUBLIC_APP_URL:'https://staging.example.test'},{NEXT_PUBLIC_SUPABASE_URL:'https://preview.example.test'},
    {VERCEL_ENV:'preview'},{VERCEL_ENV:undefined}]){
    const env={...live,...off};
    assert.equal(pinnedSoldKicksProductionAdmin(env),null);
    assert.equal(hasSoldKicksAdminAccess(owner,env),false);
    assert.equal(hasSoldKicksAdminAccess(seller,env),false);
  }
});

test('isolated sandbox and local fixtures keep their existing verified email allowlist',()=>{
  assert.equal(hasSoldKicksAdminAccess(owner,{VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:'https://sandbox.example.test',ADMIN_EMAIL:'owner@example.test'}),true);
  assert.equal(hasSoldKicksAdminAccess(seller,{ADMIN_EMAIL:'owner@example.test'}),false);
});
