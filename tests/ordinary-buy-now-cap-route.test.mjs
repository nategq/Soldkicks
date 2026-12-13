import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {ordinaryBuyNowCapRehearsal,ordinaryBuyNowExistingPreviewCapsMisconfigured} from '../src/lib/ordinary-buy-now-cap-rehearsal.ts';

test('only the isolated Buy Now review Preview can rehearse beta limits',()=>{
  const enabled={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks/ordinary-buyer-order-status-review',
    NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',ORDINARY_BUY_NOW_ENABLED:'sandbox',
    ORDINARY_BUY_NOW_BETA_CAPS_REHEARSAL:'1'};
  assert.equal(ordinaryBuyNowCapRehearsal(enabled),true);
  for(const field of Object.keys(enabled))assert.equal(ordinaryBuyNowCapRehearsal({...enabled,[field]:'wrong'}),false);
  assert.equal(ordinaryBuyNowCapRehearsal({...enabled,VERCEL_ENV:'production'}),false);
});

test('ordinary checkout checks both new and replayed sessions before returning the URL',()=>{
  const route=readFileSync(new URL('../src/app/api/ordinary-buy-now/checkout/route.ts',import.meta.url),'utf8');
  const first=route.indexOf('await verifyBetaReservation();');
  const last=route.lastIndexOf('await verifyBetaReservation();');
  assert.match(route,/capRehearsal\s*\?db\.rpc\('reserve_ordinary_buy_now_cap_rehearsal'/);
  assert.ok(first>route.indexOf("rpc('reserve_ordinary_buy_now_cap_rehearsal'"));
  assert.ok(first<route.indexOf('checkout.sessions.retrieve'));
  const mint=route.indexOf('if(!o.session_id)await verifyBetaReservation();');
  assert.ok(mint>route.indexOf('beta_ship_to:shipTo'));
  assert.ok(mint<route.indexOf('checkout.sessions.create'));
  assert.ok(last>route.indexOf('checkout.sessions.create'));
  assert.ok(last<route.indexOf('return {url:hosted.href}'));
  assert.match(route,/ordinary_buy_now_cap_rehearsal_authorized',\{p_order:o\.id,p_buyer:buyer\.id\}/);
  assert.match(route,/if\(data!==true\)throw/);
});

test('existing credential branch fails closed on any wrong rehearsal coordinate',()=>{
  const head='a'.repeat(40);
  const scope={VERCEL_ENV:'preview',VERCEL_TARGET_ENV:'preview',VERCEL_PROJECT_ID:'prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx',
    VERCEL_GIT_COMMIT_REF:'soldkicks/ordinary-production-review',VERCEL_GIT_COMMIT_SHA:head,
    VERCEL_URL:'soldkicks-a1b2c3d4-extra-a4a9.vercel.app',STRIPE_MODE:'test',
    NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',ORDINARY_BUY_NOW_ENABLED:'sandbox',
    ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY:'rk_test_'+'f'.repeat(24),ORDINARY_BUY_NOW_BETA_CAPS_REHEARSAL:'1',
    ORDINARY_BUY_NOW_BETA_CAPS_EXISTING_PREVIEW_SHA:head};
  assert.equal(ordinaryBuyNowCapRehearsal(scope),true);
  assert.equal(ordinaryBuyNowExistingPreviewCapsMisconfigured(scope),false);
  for(const [field,value] of Object.entries({VERCEL_ENV:'production',VERCEL_TARGET_ENV:'production',
    VERCEL_PROJECT_ID:'prj_wrong',VERCEL_GIT_COMMIT_SHA:'b'.repeat(40),STRIPE_MODE:'live',VERCEL_URL:'soldkicks-git-branch-alias-extra-a4a9.vercel.app',
    NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',ORDINARY_BUY_NOW_ENABLED:'live',
    ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY:'rk_live_'+'f'.repeat(24),ORDINARY_BUY_NOW_BETA_CAPS_REHEARSAL:'',
    ORDINARY_BUY_NOW_BETA_CAPS_EXISTING_PREVIEW_SHA:'',ORDINARY_BUY_NOW_LIVE_WEBHOOK_VERIFY_ONLY:'1',ORDINARY_BUY_NOW_ONBOARDING_ONLY:'1'})){
    assert.equal(ordinaryBuyNowCapRehearsal({...scope,[field]:value}),false,field);
    assert.equal(ordinaryBuyNowExistingPreviewCapsMisconfigured({...scope,[field]:value}),true,field);
  }
  const idle={...scope,ORDINARY_BUY_NOW_BETA_CAPS_REHEARSAL:undefined,ORDINARY_BUY_NOW_BETA_CAPS_EXISTING_PREVIEW_SHA:undefined};
  assert.equal(ordinaryBuyNowCapRehearsal(idle),false);
  assert.equal(ordinaryBuyNowExistingPreviewCapsMisconfigured(idle),false);
  const runtime=readFileSync(new URL('../src/lib/ordinary-buy-now-runtime.ts',import.meta.url),'utf8');
  assert.match(runtime,/if\(ordinaryBuyNowExistingPreviewCapsMisconfigured\(env\)\)return null;\s*const role=ordinaryLiveRole\(env\)/);
  const route=readFileSync(new URL('../src/app/api/ordinary-buy-now/checkout/route.ts',import.meta.url),'utf8');
  assert.match(route,/capRehearsal&&new URL\(request\.url\)\.origin!==config\.origin/);
});
