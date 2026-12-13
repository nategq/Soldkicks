import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {ordinaryBuyNowCapRehearsal} from '../src/lib/ordinary-buy-now-cap-rehearsal.ts';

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
