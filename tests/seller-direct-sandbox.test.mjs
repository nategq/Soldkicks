import {test} from 'node:test';
import assert from 'node:assert/strict';
import {directSandboxEnabled,sellerDirectApplicationFee,sellerDirectCheckout,sellerDirectPaidIntent,sellerDirectFullRefund}
  from '../src/lib/seller-direct-sandbox.mjs';

const env = {VERCEL_ENV:'preview',STRIPE_MODE:'test',SOLDKICKS_CONNECT_DIRECT_SANDBOX:'enabled',
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_test_FixtureKeyOnly',SOLDKICKS_CONNECT_SANDBOX_SELLER:'acct_TestOnly'};
const order = {id:'00000000-0000-0000-0000-000000000001',isOfficial:false,livemode:false,
  sellerAccountId:'acct_TestOnly',listingType:'buy_now',currency:'usd',totalCents:1050,feeCents:74,
  sessionId:'cs_test_Fixture',paymentIntentId:'pi_Fixture',status:'paid'};
const acct = {id:order.sellerAccountId,country:'US',charges_enabled:true,payouts_enabled:true,
  controller:{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'}}};

test('Sandbox requires one explicit project, account, key mode and flag',()=>{
  assert.equal(directSandboxEnabled(env),true);
  for(const changed of [{VERCEL_ENV:'production'},{STRIPE_MODE:'live'},{SOLDKICKS_CONNECT_DIRECT_SANDBOX:'disabled'},
    {SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_live_FixtureKeyOnly'},
    {NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'}]) {
    assert.equal(directSandboxEnabled({...env,...changed}),false);
    assert.throws(()=>sellerDirectCheckout(order,acct,{...env,...changed}));
  }
});

test('direct Checkout takes 7%, scopes the session and never carries platform cards or a destination',()=>{
  assert.equal(sellerDirectApplicationFee(1050),74);
  assert.equal(sellerDirectApplicationFee(1000),70);
  assert.throws(()=>sellerDirectApplicationFee(Number.MAX_SAFE_INTEGER));
  const {checkout,options}=sellerDirectCheckout(order,acct,env);
  assert.equal(checkout.payment_intent_data.application_fee_amount,74);
  assert.deepEqual(checkout.allowed_payment_method_types,['card']);
  assert.equal('payment_method_types' in checkout,false);
  assert.equal(options.stripeAccount,acct.id);
  assert.match(options.idempotencyKey, new RegExp(order.id+'$'));
  for(const field of ['transfer_data','on_behalf_of','customer','payment_method']){
    assert.equal(field in checkout,false);
    assert.equal(field in checkout.payment_intent_data,false);
  }
});

test('handler refuses ineligible account, Official or auction orders and unexpected amounts',()=>{
  for(const changed of [{id:'acct_SomeoneElse'},{country:'CA'},{payouts_enabled:false},
    {controller:{...acct.controller,fees:{payer:'application'}}},
    {controller:{...acct.controller,losses:{payments:'application'}}},
    {controller:{...acct.controller,stripe_dashboard:{type:'express'}}}]){
    assert.throws(()=>sellerDirectCheckout(order,{...acct,...changed},env));
  }
  for(const changed of [{isOfficial:true},{livemode:true},{listingType:'auction'},
    {sellerAccountId:'acct_SomeoneElse'},{feeCents:75}]){
    assert.throws(()=>sellerDirectCheckout({...order,...changed},acct,env));
  }
});

test('only a verified seller-scoped paid session and matching intent can reconcile',()=>{
  const {checkout:{metadata}}=sellerDirectCheckout(order,acct,env);
  const event={account:order.sellerAccountId,livemode:false,type:'checkout.session.completed',data:{object:{id:order.sessionId}}};
  const session={id:order.sessionId,livemode:false,status:'complete',mode:'payment',
    payment_status:'paid',currency:'usd',amount_total:order.totalCents,payment_intent:order.paymentIntentId,metadata};
  const intent={id:order.paymentIntentId,livemode:false,status:'succeeded',currency:'usd',amount:order.totalCents,
    amount_received:order.totalCents,application_fee_amount:order.feeCents,transfer_data:null,metadata};
  assert.equal(sellerDirectPaidIntent(order,event,session,intent,env),order.paymentIntentId);
  assert.throws(()=>sellerDirectPaidIntent(order,{...event,account:'acct_SomeoneElse'},session,intent,env));
  assert.throws(()=>sellerDirectPaidIntent(order,{...event,livemode:true},session,intent,env));
  assert.throws(()=>sellerDirectPaidIntent({...order,sessionId:'cs_test_Different'},event,session,intent,env));
  assert.throws(()=>sellerDirectPaidIntent(order,event,{...session,payment_status:'unpaid'},intent,env));
  assert.throws(()=>sellerDirectPaidIntent(order,event,session,{...intent,amount_received:100},env));
  assert.throws(()=>sellerDirectPaidIntent(order,event,session,{...intent,transfer_data:{}},env));
  assert.throws(()=>sellerDirectPaidIntent(order,event,session,{...intent,application_fee_amount:0},env));
  assert.throws(()=>sellerDirectPaidIntent(order,event,session,{...intent,metadata:{}},env));
});

test('paid direct refunds are seller-scoped and do not reverse a transfer',()=>{
  const result=sellerDirectFullRefund(order,env);
  assert.deepEqual(result.refund,{payment_intent:'pi_Fixture',amount:1050,refund_application_fee:true});
  assert.equal(result.options.stripeAccount,acct.id);
  assert.throws(()=>sellerDirectFullRefund({...order,status:'pending'},env));
  assert.throws(()=>sellerDirectFullRefund({...order,isOfficial:true},env));
});

test('adapter uses only its dedicated key and scopes Checkout to seller; Official is no-op',async()=>{
  const {createSellerDirectSandboxSession}=await import('../src/lib/seller-direct-sandbox-checkout.mjs');
  const calls=[];
  function Stripe(key){
    calls.push({key});
    return {accounts:{retrieve:async id=>(calls.push({id}),acct)},
      checkout:{sessions:{create:async(params,opts)=>(calls.push({params,opts}),
        {id:order.sessionId,livemode:false,url:'https://checkout.stripe.com/c/pay/fixture'})}}};
  }
  const input={Stripe,env:{...env,VERCEL_URL:'soldkicks-test.vercel.app'},
    order:{...order,status:'pending',sessionId:null,expiresAt:'2026-12-06T18:55:00Z'},now:Date.parse('2026-12-06T18:10:00Z'),title:'Fixture sneaker',
    successUrl:'https://soldkicks-test.vercel.app/order/complete',
    cancelUrl:'https://soldkicks-test.vercel.app/bag'};
  await assert.rejects(createSellerDirectSandboxSession({...input,order:{...input.order,isOfficial:true}}));
  await assert.rejects(createSellerDirectSandboxSession({...input,cancelUrl:'https://example.com/bag'}));
  assert.equal(calls.find(call=>call.id||call.params),undefined);
  assert.equal((await createSellerDirectSandboxSession(input)).id,order.sessionId);
  assert.equal(calls.at(-1).opts.stripeAccount,acct.id);
  assert.equal(calls.at(-1).params.line_items[0].price_data.unit_amount,order.totalCents);
  assert.equal(calls.at(-1).params.expires_at,Date.parse(input.order.expiresAt)/1000);
  assert.equal(calls.at(-1).params.payment_intent_data.application_fee_amount,74);
  assert.ok(calls.filter(call=>call.key).every(call=>call.key===env.SOLDKICKS_CONNECT_SANDBOX_KEY));
});


test('Sandbox payment retrieval requires an authentic connected-account signature before lookups',async()=>{
  const {retrieveSellerDirectSandboxPayment}=await import('../src/lib/seller-direct-sandbox-checkout.mjs');
  const {checkout:{metadata}}=sellerDirectCheckout(order,acct,env);
  const signedEvent={id:'evt_fixture',account:acct.id,livemode:false,type:'checkout.session.completed',data:{object:{id:order.sessionId}}};
  const session={id:order.sessionId,mode:'payment',livemode:false,status:'complete',payment_status:'paid',currency:'usd',
    amount_total:order.totalCents,payment_intent:order.paymentIntentId,metadata};
  const intent={id:order.paymentIntentId,status:'succeeded',livemode:false,currency:'usd',amount:order.totalCents,
    amount_received:order.totalCents,application_fee_amount:order.feeCents,metadata};
  const scope=[];
  let event=signedEvent;
  function Stripe(){
    return {
      webhooks:{constructEvent:(body,signature,secret)=>{
        assert.equal(body,'fixture-payload'); assert.equal(secret,'whsec_sandboxFixtureTestOnly');
        if(signature!=='fixture-signature')throw new Error('bad signature');
        return event;
      }},
      checkout:{sessions:{retrieve:async(id,_options,opts)=>(assert.equal(id,session.id),scope.push(opts.stripeAccount),session)}},
      paymentIntents:{retrieve:async(id,_options,opts)=>(assert.equal(id,intent.id),scope.push(opts.stripeAccount),intent)},
    };
  }
  const input={Stripe,env:{...env,SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET:'whsec_sandboxFixtureTestOnly'},
    order,rawBody:'fixture-payload',signature:'fixture-signature'};
  await assert.rejects(retrieveSellerDirectSandboxPayment({...input,signature:'wrong-signature'}),/bad signature/);
  event={...signedEvent,account:'acct_WrongSeller'};
  await assert.rejects(retrieveSellerDirectSandboxPayment(input),/Unexpected seller scope or payment mode/);
  assert.deepEqual(scope,[]);
  event=signedEvent;
  assert.equal((await retrieveSellerDirectSandboxPayment(input)).intentId,order.paymentIntentId);
  assert.deepEqual(scope,[acct.id,acct.id]);
});

test('the actual Stripe SDK validates fixture signatures without contacting Stripe',async()=>{
  const {default:Stripe}=await import('stripe');
  const {readSellerDirectSandboxEvent}=await import('../src/lib/seller-direct-sandbox-checkout.mjs');
  const secret='whsec_fixtureOnlySignatureSecret';
  const rawBody=JSON.stringify({id:'evt_FixtureSigned',account:acct.id,livemode:false,type:'checkout.session.completed',data:{object:{id:order.sessionId}}});
  const provider=new Stripe(env.SOLDKICKS_CONNECT_SANDBOX_KEY);
  const signature=provider.webhooks.generateTestHeaderString({payload:rawBody,secret});
  const input={Stripe,env:{...env,SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET:secret},rawBody,signature};
  assert.equal(readSellerDirectSandboxEvent(input).account,acct.id);
  assert.throws(()=>readSellerDirectSandboxEvent({...input,rawBody:rawBody+' '}),/signature/i);
});
test('allows a restricted credential only in the isolated test lane', () => {
  assert.equal(directSandboxEnabled({...env,SOLDKICKS_CONNECT_SANDBOX_KEY:'rk_test_FixtureRestricted'}),true);
  assert.equal(directSandboxEnabled({...env,SOLDKICKS_CONNECT_SANDBOX_KEY:'rk_live_FixtureRestricted'}),false);
  assert.equal(directSandboxEnabled({...env,VERCEL_ENV:'production',SOLDKICKS_CONNECT_SANDBOX_KEY:'rk_test_FixtureRestricted'}),false);
});
