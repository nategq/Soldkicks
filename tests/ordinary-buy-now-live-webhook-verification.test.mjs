import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import Stripe from 'stripe';
import {ordinaryLiveRole,ordinaryWebhookSigningSecrets} from '../src/lib/ordinary-buy-now-live-gates.ts';

const requested={
  VERCEL_ENV:'production',
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  ORDINARY_BUY_NOW_LIVE_WEBHOOK_VERIFY_ONLY:'1',
  ORDINARY_BUY_NOW_INTAKE_PAUSED:'1',
  STRIPE_LIVE_SECRET_KEY:'sk_live_mock',
  ORDINARY_BUY_NOW_CONNECT_WEBHOOK_SECRET:'whsec_fixtureConnectSecretOnly',
  ORDINARY_BUY_NOW_CHECKOUT_WEBHOOK_SECRET:'whsec_fixtureCheckoutSecretOnly',
};

test('live webhook verification is incompatible with live seller enablement and defaults off',()=>{
  assert.equal(ordinaryLiveRole({}),null);
  assert.equal(ordinaryLiveRole({...requested,VERCEL_ENV:'preview'}),null);
  assert.equal(ordinaryLiveRole({...requested,ORDINARY_BUY_NOW_INTAKE_PAUSED:'0'}),null);
  assert.equal(ordinaryLiveRole({...requested,ORDINARY_BUY_NOW_ENABLED:'live'}),null);
  assert.equal(ordinaryLiveRole({...requested,ORDINARY_BUY_NOW_LIVE_WEBHOOK_VERIFY_ONLY:'0',ORDINARY_BUY_NOW_ENABLED:'live'}),'seller');
  assert.equal(ordinaryLiveRole(requested),'verify');
  assert.ok(ordinaryWebhookSigningSecrets(requested));
  assert.equal(ordinaryWebhookSigningSecrets({}),null);
  assert.equal(ordinaryWebhookSigningSecrets({...requested,STRIPE_LIVE_CHECKOUT_WEBHOOK_SECRET:requested.ORDINARY_BUY_NOW_CHECKOUT_WEBHOOK_SECRET}),null);
  assert.equal(ordinaryWebhookSigningSecrets({...requested,ORDINARY_BUY_NOW_CONNECT_WEBHOOK_SECRET:requested.ORDINARY_BUY_NOW_CHECKOUT_WEBHOOK_SECRET}),null);
});

test('exact webhook route handlers authenticate live-scope fixtures without writing seller or order state',async()=>{
  const empty='data:text/javascript,export default {}';
  const stub=src=>'data:text/javascript,'+encodeURIComponent(src);
  const server=stub(`
    export class RequestError extends Error {
      constructor(message,status){super(message);this.status=status;}
    }
    export function viewer(){throw new Error('Unexpected viewer access');}
    export function requireMarketplaceAccess(){throw new Error('Unexpected marketplace access');}
    export function admin(){return {from(table){return {
      select(key) {
        if(key!==(table==='ordinary_buy_now_sellers'?'user_id':'id'))throw new Error('unexpected data read');
        return {eq(key,mode){
          if(key!=='livemode'||mode!==true)throw new Error('unexpected read scope');
          return {limit(count){
            if(count!==1)throw new Error('unexpected count');
            return Promise.resolve({error:null,data:process.env.TEST_EXISTING_ORDINARY_DATA===table?[{}]:[]});
          }};
        }};
      }
    };}};}
  `);
  const seller=stub(`
    export function findOrdinarySellerByAccount(){throw new Error('Unexpected seller access');}
    export function reconcileOrdinarySeller(){throw new Error('Unexpected reconciliation');}
  `);
  const source=new URL('../src/',import.meta.url);
  const hook=registerHooks({resolve(specifier,context,next){
    if(specifier==='server-only')return {url:empty,shortCircuit:true};
    if(specifier==='./server'||specifier==='@/lib/server')return {url:server,shortCircuit:true};
    if(specifier==='@/lib/ordinary-buy-now-seller')return {url:seller,shortCircuit:true};
    if(specifier.startsWith('@/'))return next(new URL(specifier.slice(2)+'.ts',source).href,context);
    if(specifier.startsWith('./')&&!specifier.endsWith('.ts')&&context.parentURL?.startsWith(source.href))
      return next(specifier+'.ts',context);
    return next(specifier,context);
  }});
  const keys=[...Object.keys(requested),'ORDINARY_BUY_NOW_ENABLED','TEST_EXISTING_ORDINARY_DATA'];
  const old=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  try{
    Object.assign(process.env,requested);
    delete process.env.ORDINARY_BUY_NOW_ENABLED;
    delete process.env.TEST_EXISTING_ORDINARY_DATA;
    const {ordinarySettings,ordinaryWebhookConfig}=await import('../src/lib/ordinary-buy-now-runtime.ts');
    const {POST:connect}=await import('../src/app/api/ordinary-buy-now/connect-events/route.ts');
    const {POST:checkout}=await import('../src/app/api/ordinary-buy-now/checkout-events/route.ts');
    assert.equal(ordinarySettings(),null);
    assert.equal(ordinaryWebhookConfig().verifyOnly,true);
    const fixtureStripe=new Stripe('sk_test_localFixtureSigningOnly');
    const account='acct_fixtureseller';
    const thin={id:'evt_local_fixture',object:'v2.core.event',created:new Date().toISOString(),livemode:true,
      type:'v2.core.account[configuration.merchant].capability_status_updated',
      related_object:{type:'v2.core.account',id:account,url:'/v2/core/accounts/'+account}};
    const snapshot={id:'evt_local_fixture',object:'event',livemode:true,account,
      type:'checkout.session.expired',data:{object:{id:'cs_live_LocalFixture',object:'checkout.session'}}};
    const call=(handler,route,event,secret,origin='https://soldkicks.com')=>{
      const payload=JSON.stringify(event);
      const signature=secret&&fixtureStripe.webhooks.generateTestHeaderString({payload,secret});
      return handler(new Request(origin+'/api/ordinary-buy-now/'+route,{
        method:'POST',body:payload,headers:signature?{'stripe-signature':signature}:{},
      }));
    };
    const connectKey=requested.ORDINARY_BUY_NOW_CONNECT_WEBHOOK_SECRET;
    const checkoutKey=requested.ORDINARY_BUY_NOW_CHECKOUT_WEBHOOK_SECRET;
    assert.equal((await call(connect,'connect-events',thin,connectKey)).status,202);
    assert.equal((await call(checkout,'checkout-events',snapshot,checkoutKey)).status,202);
    assert.equal((await call(checkout,'checkout-events',snapshot,null)).status,400);
    assert.equal((await call(connect,'connect-events',thin,checkoutKey)).status,400);
    assert.equal((await call(checkout,'checkout-events',{...snapshot,livemode:false},checkoutKey)).status,400);
    assert.equal((await call(connect,'connect-events',{...thin,livemode:false},connectKey)).status,400);
    assert.equal((await call(checkout,'checkout-events',snapshot,checkoutKey,'https://not-soldkicks.example')).status,404);
    process.env.TEST_EXISTING_ORDINARY_DATA='ordinary_buy_now_orders';
    assert.equal((await call(checkout,'checkout-events',snapshot,checkoutKey)).status,503);
    process.env.TEST_EXISTING_ORDINARY_DATA='ordinary_buy_now_sellers';
    assert.equal((await call(connect,'connect-events',thin,connectKey)).status,503);
    process.env.ORDINARY_BUY_NOW_INTAKE_PAUSED='0';
    assert.equal((await call(connect,'connect-events',thin,connectKey)).status,404);
    process.env.ORDINARY_BUY_NOW_INTAKE_PAUSED='1';
    process.env.ORDINARY_BUY_NOW_ENABLED='live';
    assert.equal(ordinarySettings(),null);
    assert.equal((await call(connect,'connect-events',thin,connectKey)).status,404);
  }finally{
    hook.deregister();
    for(const key of keys)if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];
  }
});
