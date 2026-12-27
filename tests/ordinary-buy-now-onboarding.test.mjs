import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import Stripe from 'stripe';
import {
  ordinaryHostedOnboardingLink,ordinaryEnrollmentRetryAllowed,ordinaryTermsVersion,
} from '../src/lib/ordinary-buy-now-onboarding.ts';

test('Stripe account links are HTTPS on the hosted setup path and no other origin',()=>{
  const good='https://connect.stripe.com/setup/s/account_link';
  assert.equal(ordinaryHostedOnboardingLink(good),good);
  for(const bad of ['https://connect.stripe.com.example.test/setup/not-stripe',
    'https://connect.stripe.com@evil.example/setup/s/fake','https://evil@connect.stripe.com/setup/s/account_link',
    'http://connect.stripe.com/setup/s/account_link','https://connect.stripe.com/setup/../../test',
    'https://connect.stripe.com/other','/setup/s/account_link',good+'#fragment']){
    assert.equal(ordinaryHostedOnboardingLink(bad),null,bad);
  }
});

test('unbound enrollment retry is bounded before Stripe can expire the idempotency key',()=>{
  const now=Date.parse('2026-12-12T15:00:00Z');
  assert.equal(ordinaryEnrollmentRetryAllowed(new Date(now).toISOString(),now),true);
  assert.equal(ordinaryEnrollmentRetryAllowed(new Date(now-21*3600_000).toISOString(),now),true);
  for(const time of [new Date(now+1000).toISOString(),new Date(now-22*3600_000).toISOString(),'invalid']){
    assert.equal(ordinaryEnrollmentRetryAllowed(time,now),false);
  }
});

test('seller enrollment API and event recipient state remain separate from legacy auction state',()=>{
  const read=path=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8');
  const route=read('app/api/ordinary-buy-now/onboard/route.ts');
  const webhook=read('app/api/ordinary-buy-now/connect-events/route.ts');
  const storage=read('lib/ordinary-buy-now-seller.ts');
  assert.equal(ordinaryTermsVersion,'2026-12-12-direct-v1');
  assert.match(route,/z\.literal\(ordinaryTermsVersion\)/);
  assert.match(route,/email_confirmed_at/);
  assert.match(route,/headers\.get\('origin'\)!==config\.origin/);
  assert.match(webhook,/verifyOrdinaryConnectEvent\(config\.stripe\.webhooks,raw,signature,secret/);
  assert.match(webhook,/findOrdinarySellerByAccount\(event\.accountId,config\.livemode\)/);
  assert.match(storage,/\bordinary_buy_now_sellers\b/);
  for(const file of [route,webhook,storage]){
    assert.doesNotMatch(file,/(?:soldkicks_live_direct_seller_pilot|stripe_preview_account_id|seller_verified\s*:)/);
  }
});

test('Stripe SDK verifies the signed raw body and rejects scope, mode, tamper and age',async()=>{
  const loader=registerHooks({
    resolve(specifier,context,next){
      if(specifier==='./ordinary-buy-now-onboarding'&&context.parentURL?.endsWith('/ordinary-buy-now-connect-event.ts')){
        return next(specifier+'.ts',context);
      }
      return next(specifier,context);
    },
  });
  let verify;
  try{({verifyOrdinaryConnectEvent:verify}=await import('../src/lib/ordinary-buy-now-connect-event.ts'));}
  finally{loader.deregister();}
  const stripe=new Stripe('sk_test_fixture');
  const secret=['whsec','FixtureOnlySyntheticConnectSigningSecret'].join('_');
  const account='acct_fixtureSeller';
  const platform='acct_fixturePlatform';
  const base={id:'evt_fixture',type:'account.updated',livemode:false,account,data:{object:{object:'account',id:account}}};
  function verifySigned(event,overrides={}){
    const payload=JSON.stringify(event);
    const signature=stripe.webhooks.generateTestHeaderString({payload,secret,...overrides});
    return verify(stripe.webhooks,Buffer.from(payload),signature,secret,false,platform);
  }
  assert.deepEqual(verifySigned(base),{kind:'seller',accountId:account});
  assert.deepEqual(verifySigned({...base,type:'account.created'}),{kind:'ignore'});
  for(const event of [{...base,livemode:true},{...base,account:platform},{...base,account:undefined},
    {...base,data:{object:{object:'account',id:'acct_someoneElse'}}}]){
    assert.throws(()=>verifySigned(event));
  }
  assert.throws(()=>verifySigned(base,{secret:['whsec','FixtureOnlyOtherSigningSecret'].join('_')}));
  assert.throws(()=>verifySigned(base,{timestamp:Math.floor(Date.now()/1000)-600}));
  const signature=stripe.webhooks.generateTestHeaderString({payload:JSON.stringify(base),secret});
  assert.throws(()=>verify(stripe.webhooks,Buffer.from(JSON.stringify({...base,livemode:true})),signature,secret,false,platform));
});

test('a signed v2 account capability event is scoped to its related seller and mode',async()=>{
  const {verifyOrdinaryV2ConnectEvent:verify}=await import('../src/lib/ordinary-buy-now-connect-event.ts');
  const stripe=new Stripe('sk_test_fixture');
  const secret=['whsec','FixtureOnlySyntheticConnectSigningSecret'].join('_');
  const account='acct_fixtureSeller';
  const platform='acct_fixturePlatform';
  const base={id:'evt_test',object:'v2.core.event',created:new Date().toISOString(),livemode:false,
    type:'v2.core.account[configuration.merchant].capability_status_updated',
    related_object:{type:'v2.core.account',id:account,url:'/v2/core/accounts/'+account}};
  const check=(data,key=secret)=>{
    const payload=JSON.stringify(data);
    return verify(stripe,Buffer.from(payload),stripe.webhooks.generateTestHeaderString({payload,secret:key}),secret,false,platform);
  };
  assert.deepEqual(check(base),{kind:'seller',accountId:account});
  assert.throws(()=>check({...base,livemode:true}));
  assert.throws(()=>check({...base,related_object:{...base.related_object,id:platform}}));
  assert.throws(()=>check(base,['whsec','FixtureOnlyWrongSigningSecret'].join('_')));
});

test('pausing new ordinary checkout does not disable the existing settlement handler',async()=>{
  const {ordinaryCheckoutIntakePaused}=await import('../src/lib/ordinary-buy-now-onboarding.ts');
  assert.equal(ordinaryCheckoutIntakePaused({ORDINARY_BUY_NOW_INTAKE_PAUSED:'1'}),true);
  assert.equal(ordinaryCheckoutIntakePaused({}),false);
  const routes=new URL('../src/app/api/ordinary-buy-now/',import.meta.url);
  const incoming=readFileSync(new URL('checkout/route.ts',routes),'utf8');
  const settlement=readFileSync(new URL('checkout-events/route.ts',routes),'utf8');
  assert.ok(incoming.indexOf('ordinaryCheckoutIntakePaused(process.env)')<incoming.indexOf("db.rpc('reserve_ordinary_buy_now'"));
  assert.doesNotMatch(settlement,/ordinaryCheckoutIntakePaused|ORDINARY_BUY_NOW_INTAKE_PAUSED/);
});

test('shipping details stay on the authenticated seller order page and hidden on held orders',()=>{
  const inventory=readFileSync(new URL('../src/app/sell/ordinary/inventory/page.tsx',import.meta.url),'utf8');
  assert.match(inventory,/if\(!user\?\.email_confirmed_at\|\|user\.is_anonymous\)redirect/);
  assert.match(inventory,/eq\('seller_id',user\.id\)\.eq\('livemode',config\.livemode\)\.not\('paid_at','is',null\)/);
  assert.match(inventory,/order\.state==='paid'&&!order\.hold_reason\?shipTo\.safeParse\(order\.shipping\):null/);
});
