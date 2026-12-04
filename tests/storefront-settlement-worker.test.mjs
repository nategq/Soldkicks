import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';

let fixture;
const exportsFor=(contents)=>'data:text/javascript,'+encodeURIComponent(contents);
const server=exportsFor('export const admin=()=>globalThis.__storefrontWorkerDb(); export const origin=()=>"https://soldkicks.example"; export class RequestError extends Error { constructor(message,status){super(message); this.status=status;} }');
const stripe=exportsFor('export default globalThis.__storefrontWorkerStripe;');
const storefront=exportsFor('export const storefrontHref=x=>"/@"+encodeURIComponent(x);');
const replacements={
  stripe,'@/lib/server':server,'@/lib/storefront':storefront,
  '@/lib/storefront-preview-policy':new URL('../src/lib/storefront-preview-policy.ts',import.meta.url).href,
};
registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.endsWith('/storefront-settlement.ts')&&specifier in replacements)
    return next(replacements[specifier],context);
  if(context.parentURL?.includes('/storefront-settlement')&&specifier.startsWith('./storefront-settlement-policy'))
    return next('./storefront-settlement-policy.ts',context);
  if(context.parentURL?.endsWith('/storefront-settlement-policy.ts')&&specifier==='./stripe-environment')
    return next('./stripe-environment.ts',context);
  return next(specifier,context);
}});

globalThis.__storefrontWorkerDb=()=>({
  rpc(name,args){
    if(name==='marketplace_listing_allows_new_trade')return Promise.resolve({data:!fixture.hidden,error:null});
    if(name==='prepare_storefront_preview_settlement')return Promise.resolve({data:{...fixture.attempt},error:null});
    if(name==='claim_storefront_preview_settlement'){
      fixture.attempt.lease_token=args.p_lease;
      return Promise.resolve({data:{...fixture.attempt},error:null});
    }
    throw new Error('Unexpected RPC '+name);
  },
  from(table){
    let values=null, single=false;
    const query={
      select(){return query;},eq(){return query;},gt(){return query;},order(){return query;},
      update(patch){values=patch;return query;},maybeSingle(){single=true;return query;},single(){single=true;return query;},returns(){return query;},
      then(fulfilled,rejected){
        if(table==='storefront_preview_settlements'){
          if(values){Object.assign(fixture.attempt,values);if(values.stripe_intent_id)fixture.events.push('bind');}
          const row={...fixture.attempt};
          return Promise.resolve({data:single?row:[row],error:null}).then(fulfilled,rejected);
        }
        const data=table==='sneaker_listings'?{id:'listing',seller_id:'seller'}:{username:'fixture_shop'};
        return Promise.resolve({data,error:null}).then(fulfilled,rejected);
      },
    };
    return query;
  },
});

globalThis.__storefrontWorkerStripe=class {
  static errors={StripeCardError:class extends Error{},StripeInvalidRequestError:class extends Error{}};
  constructor(key){
    assert.equal(key,'sk_test_Fixture');
    this.paymentIntents={
      create:async(params,options)=>{
        fixture.events.push('create');
        assert.equal(params.amount,5500);
        assert.equal(params.customer,'cus_Fixture');
        assert.equal(params.capture_method,'automatic');
        assert.equal(params.confirm,undefined);
        assert.equal(params.transfer_data,undefined);
        assert.equal(options.idempotencyKey,'storefront-preview-intent-attempt');
        fixture.intent={id:'pi_Fixture',livemode:false,currency:'usd',amount:5500,amount_received:0,
          customer:'cus_Fixture',payment_method:null,capture_method:'automatic',status:'requires_payment_method',metadata:params.metadata};
        return fixture.intent;
      },
      retrieve:async()=>fixture.intent,
      confirm:async(id,params,options)=>{
        fixture.events.push('confirm');
        assert.equal(fixture.attempt.stripe_intent_id,id,'Confirmation preceded ledger binding');
        assert.equal(params.off_session,true);
        assert.equal(params.payment_method,'pm_Fixture');
        assert.equal(options.idempotencyKey,'storefront-preview-confirm-attempt');
        Object.assign(fixture.intent,{
          status:fixture.decline?'requires_payment_method':'succeeded',
          amount_received:fixture.decline?0:5500,payment_method:'pm_Fixture',
          last_payment_error:fixture.decline?{code:'card_declined'}:null,
        });
        return fixture.intent;
      },
      cancel:async()=>{
        fixture.events.push('cancel');
        return Object.assign(fixture.intent,{status:'canceled'});
      },
    };
    this.checkout={sessions:{
      create:async(params,options)=>{
        fixture.events.push('checkout');
        assert.equal(fixture.intent.status,'canceled','Hosted Checkout was opened before canceling the original');
        assert.ok(fixture.attempt.stripe_intent_canceled_at);
        assert.equal(params.line_items[0].price_data.unit_amount,5500);
        assert.equal(params.metadata.purpose,'soldkicks_storefront_preview_recovery');
        assert.equal(params.payment_intent_data.capture_method,'automatic');
        assert.equal(params.allow_promotion_codes,undefined);
        assert.equal(params.success_url,'https://soldkicks.example/profile?view=purchases');
        assert.equal(params.cancel_url,params.success_url);
        assert.equal(options.idempotencyKey,'storefront-preview-checkout-attempt');
        return fixture.session={id:'cs_test_Fixture',mode:'payment',livemode:false,status:'open',payment_status:'unpaid',
          url:'https://checkout.stripe.com/c/pay/cs_test_Fixture',customer:'cus_Fixture',currency:'usd',amount_total:5500,
          metadata:params.metadata,client_reference_id:params.client_reference_id,expires_at:params.expires_at};
      },
      retrieve:async()=>fixture.session,
    }};
  }
};

const {runStorefrontSettlement,storefrontWinnerRecovery,syncStorefrontCheckout}=await import('../src/lib/storefront-settlement.ts');
const seed=(decline)=>({
  decline,events:[],intent:null,session:null,
  attempt:{id:'attempt',listing_id:'listing',buyer_id:'winner',ordinal:1,amount_cents:5500,
    stripe_customer_id:'cus_Fixture',stripe_payment_method_id:'pm_Fixture',state:'pending',
    stripe_intent_id:null,stripe_intent_canceled_at:null,recovery_session_id:null,recovery_until:null,
    paid_intent_id:null,lease_token:null,created_at:new Date().toISOString()},
});
const mode=(value)=>{process.env.STOREFRONT_SETTLEMENT_PREVIEW_ENABLED='true';
  process.env.STRIPE_MODE=value;process.env.STRIPE_SECRET_KEY='sk_test_Fixture';};

test('off-session test success binds before confirm and retries cannot create duplicate intents',async()=>{
  mode('test');fixture=seed(false);
  assert.deepEqual(await runStorefrontSettlement('listing'),{checked:1,retries:0});
  assert.deepEqual(fixture.events,['create','bind','confirm']);
  assert.equal(fixture.attempt.state,'paid');
  assert.equal(fixture.attempt.paid_intent_id,'pi_Fixture');
  assert.deepEqual(await runStorefrontSettlement('listing'),{checked:1,retries:0});
  assert.deepEqual(fixture.events,['create','bind','confirm']);
});

test('decline cancels before hosted recovery and only winning buyer receives URL',async()=>{
  mode('test');fixture=seed(true);
  const started=Date.now();
  assert.deepEqual(await runStorefrontSettlement('listing'),{checked:1,retries:0});
  assert.deepEqual(fixture.events,['create','bind','confirm','cancel','checkout']);
  assert.equal(fixture.attempt.state,'recovery_open');
  assert.ok(Math.abs(Date.parse(fixture.attempt.recovery_until)-started-24*60*60*1000)<1000);
  await assert.rejects(storefrontWinnerRecovery('other','listing'),error=>error.status===409);
  assert.deepEqual(await storefrontWinnerRecovery('winner','listing'),{url:'https://checkout.stripe.com/c/pay/cs_test_Fixture'});
  Object.assign(fixture.session,{status:'complete',payment_status:'paid',payment_intent:{
    ...fixture.intent,id:'pi_Hosted',status:'succeeded',amount_received:5500,metadata:fixture.session.metadata,
  }});
  assert.equal(await syncStorefrontCheckout(fixture.session.id),true);
  assert.equal(fixture.attempt.state,'paid');
  assert.equal(fixture.attempt.paid_intent_id,'pi_Hosted');
  assert.deepEqual(fixture.events,['create','bind','confirm','cancel','checkout']);
});

test('live mode fails before touching the offline Stripe stub',async()=>{
  mode('live');fixture=seed(false);
  await assert.rejects(runStorefrontSettlement('listing'),error=>error.status===409);
  assert.deepEqual(fixture.events,[]);
});

test('a hidden listing does not initiate Stripe requests or reissue a hosted recovery URL',async()=>{
  mode('test');fixture=seed(false);fixture.hidden=true;
  assert.deepEqual(await runStorefrontSettlement('listing'),{checked:1,retries:0});
  await assert.rejects(storefrontWinnerRecovery('winner','listing'),error=>error.status===409);
  assert.deepEqual(fixture.events,[]);
});

test('an existing moderated test payment can post its already-verified receipt, without charge or recovery actions',async()=>{
  mode('test');fixture=seed(true);
  await runStorefrontSettlement('listing');
  const originalEvents=[...fixture.events];
  fixture.hidden=true;
  Object.assign(fixture.session,{status:'complete',payment_status:'paid',payment_intent:{
    ...fixture.intent,id:'pi_Hosted',status:'succeeded',amount_received:5500,metadata:fixture.session.metadata,
  }});
  assert.equal(await syncStorefrontCheckout(fixture.session.id),true);
  assert.equal(fixture.attempt.state,'paid');
  assert.deepEqual(fixture.events,originalEvents);
});
