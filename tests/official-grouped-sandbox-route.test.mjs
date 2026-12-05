import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

class RequestError extends Error{
  constructor(message,status){super(message);this.status=status;}
}
const host='soldkicks-grouped-qa.vercel.app';
const origin='https://'+host;
const path='/api/official-grouped-sandbox';
const order='11111111-1111-4111-8111-111111111111';
const listing='22222222-2222-4222-8222-222222222222';
const buyer='33333333-3333-4333-8333-333333333333';
const session='cs_test_GroupedQA1';
const intent='pi_GroupedQA1';
const flow='soldkicks_official_grouped_sandbox_v1';
const stripeAccount='acct_1UhOA1LgC2aFSiLC';
const project='uorfkmptxsgwdkezacyc';
const config={
  VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-smartscan-autoscan',VERCEL_URL:host,VERCEL_BRANCH_URL:host,
  NEXT_PUBLIC_SUPABASE_URL:'https://'+project+'.supabase.co',OFFICIAL_GROUPED_SANDBOX:'enabled',
  OFFICIAL_VARIANT_SANDBOX:'enabled',STRIPE_MODE:'test',OFFICIAL_AUCTION_SANDBOX_DATABASE_REF:project,
  SUPABASE_SERVICE_ROLE_KEY:'sb_secret_mock_only',OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM:stripeAccount,
  OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY:'sk_test_mockOnly',
};
const meta={flow,qa_order_id:order,qa_listing_id:listing};
const st={};
const services={
  RequestError,
  endpoint:handler=>async request=>{
    try{return Response.json(await handler(request));}
    catch(error){return Response.json({error:error.message},{status:error.status??400});}
  },
  viewer:async()=>{st.calls.push('viewer');return st.viewer;},
  requireMarketplaceAccess:async(id,check)=>assert.deepEqual([id,check],[buyer,true]),
  requireListingTradeAccess:async(id,actor)=>assert.deepEqual([id,actor],[listing,buyer]),
  admin:()=>({
    rpc:async(name,args)=>{
      st.calls.push({name,args});
      if(name==='reserve_official_grouped_sandbox_checkout')return {data:st.order};
      if(name==='complete_official_grouped_sandbox_checkout'){
        st.order.stripe_payment_intent_id=intent;st.order.status='awaiting_shipment';return {data:true};
      }
      if(name==='expire_official_grouped_sandbox_checkout'){
        const changed=st.order.status!=='expired';st.order.status='expired';return {data:changed};
      }
      throw new Error('Unexpected RPC '+name);
    },
    from:table=>{
      assert.equal(table,'orders');
      const predicates=[];
      let update=null;
      const query={
        select:()=>query,
        eq:(k,v)=>{predicates.push([k,v]);return query;},
        is:(k,v)=>{predicates.push([k,v]);return query;},
        or:()=>query,
        update:v=>{update=v;return query;},
        maybeSingle:async()=>{
          if(predicates.some(([k,v])=>st.order[k]!==v))return {data:null};
          if(update){
            st.calls.push({bound:update,predicates});Object.assign(st.order,update);return {data:{id:order}};
          }
          return {data:st.order};
        },
      };
      return query;
    },
  }),
  officialVariantQaStripe:async(key,account)=>{
    assert.equal(key,'sk_test_mockOnly');
    assert.equal(account,stripeAccount);
    st.calls.push('verify sandbox account and test balance');
    if(!st.providerMode)throw new RequestError('Wrong Stripe account or mode.',409);
    return {
      checkout:{sessions:{
        create:async(params,options)=>{st.calls.push({params,options});return st.session;},
        retrieve:async id=>{assert.equal(id,session);return st.session;},
        listLineItems:async(id,options)=>{
          assert.equal(id,session);assert.deepEqual(options,{limit:2});return st.items;
        },
        expire:async(id)=>{assert.equal(id,session);st.calls.push('stripe expire');st.session.status='expired';return st.session;},
      }},
      paymentIntents:{retrieve:async(id,options)=>{
        assert.equal(id,intent);assert.deepEqual(options,{expand:['latest_charge']});return st.pi;
      }},
    };
  },
};
const symbol=Symbol.for('soldkicks.grouped-sandbox-checkout.test');
globalThis[symbol]=services;
const fake='data:text/javascript,'+encodeURIComponent("export const {RequestError,endpoint,viewer,requireMarketplaceAccess,requireListingTradeAccess,admin,officialVariantQaStripe}=globalThis[Symbol.for('soldkicks.grouped-sandbox-checkout.test')];");
const root=new URL('../src/lib/',import.meta.url);
const hook=registerHooks({resolve(spec,context,next){
  if(spec==='@/lib/server'||spec==='@/lib/official-variant-qa-stripe')return next(fake,context);
  if(spec.startsWith('@/lib/'))return next(new URL(spec.slice(6)+'.ts',root).href,context);
  if(spec==='./official-variant-qa-environment')return next(new URL('official-variant-qa-environment.ts',root).href,context);
  return next(spec,context);
}});
let POST;
try{({POST}=await import('../src/app/api/official-grouped-sandbox/route.ts'));}
finally{hook.deregister();}
function fixtures(){
  Object.assign(process.env,config);
  const expires=Math.floor(Date.now()/1000)+1800;
  Object.assign(st,{
    calls:[],providerMode:true,viewer:{id:buyer,email:'qa-grouped@test.invalid',email_confirmed_at:'confirmed'},
    order:{id:order,buyer_id:buyer,listing_id:listing,is_official:true,is_dropship:false,official_grouped_sandbox:true,
      official_preview_auction_id:null,payment_livemode:false,fee_cents:0,stripe_account_id:null,quantity:2,unit_price_cents:12000,
      amount_cents:24000,status:'pending',stripe_session_id:null,stripe_payment_intent_id:null,sneaker_title:'Sandbox Grouped QA test shoe',
      checkout_expires_at:new Date(expires*1000).toISOString()},
    session:{id:session,livemode:false,metadata:{...meta},mode:'payment',currency:'usd',amount_total:24000,amount_subtotal:24000,
      status:'open',payment_status:'unpaid',expires_at:expires,client_reference_id:order,payment_method_types:['card'],
      url:'https://checkout.stripe.com/c/pay/'+session,payment_intent:null},
    items:{has_more:false,data:[{quantity:2,currency:'usd',price:{unit_amount:12000,currency:'usd'},amount_subtotal:24000,
      amount_total:24000,amount_tax:0,amount_discount:0}]},
  });
  st.viewer.email='qa-grouped@soldkicks-sandbox.invalid';
}
function paid(){
  st.order.stripe_session_id=session;
  Object.assign(st.session,{status:'complete',payment_status:'paid',payment_intent:intent});
  st.pi={id:intent,livemode:false,metadata:{...meta},status:'succeeded',amount:24000,amount_received:24000,currency:'usd',
    application_fee_amount:null,latest_charge:{payment_intent:intent,livemode:false,captured:true,paid:true,amount_refunded:0,
      refunded:false,disputed:false,currency:'usd',amount:24000,amount_captured:24000,application_fee_amount:null,
      payment_method_details:{type:'card'}}};
}
const start={action:'start',listingId:listing,quantity:2};
const read={action:'read',orderId:order};
const request=(data,from=origin)=>POST(new Request(origin+path,{method:'POST',headers:{origin:from,'content-type':'application/json'},body:JSON.stringify(data)}));
const rpc=()=>st.calls.filter(call=>call.name);
const exact={p_order:order,p_session:session,p_quantity:2,p_unit_price_cents:12000,p_amount:24000};

test('closed by default and in prod/wrong branch/database/account; foreign origin rejected before services',async()=>{
  for(const change of [
    {OFFICIAL_GROUPED_SANDBOX:'disabled'},{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'changed'},
    {NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
    {OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM:'acct_unexpected'},
    {OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY:'sk_live_notAllowed'},
  ]){
    fixtures();Object.assign(process.env,change);
    assert.equal((await request(start)).status,404);assert.deepEqual(st.calls,[]);
  }
  fixtures();assert.equal((await request(start,'https://foreign.example')).status,403);assert.deepEqual(st.calls,[]);
});

test('only confirmed synthetic buyer and confirmed Stripe Sandbox account may reserve',async()=>{
  fixtures();st.viewer.email='buyer@example.com';
  assert.equal((await request(start)).status,403);assert.deepEqual(rpc(),[]);
  fixtures();st.viewer.email_confirmed_at=null;
  assert.equal((await request(start)).status,403);assert.deepEqual(rpc(),[]);
  fixtures();st.providerMode=false;
  assert.equal((await request(start)).status,409);assert.deepEqual(rpc(),[]);
  fixtures();assert.equal((await request({...start,quantity:1.5})).status,400);assert.deepEqual(rpc(),[]);
});

test('server reserves exact child and quantity, creates direct test Checkout and binds it before return',async()=>{
  fixtures();
  const result=await request(start);
  assert.equal(result.status,200);
  assert.equal(result.headers.get('Cache-Control'),'private, no-store');
  assert.deepEqual(await result.json(),{url:'https://checkout.stripe.com/c/pay/'+session,orderId:order});
  assert.deepEqual(rpc(),[{name:'reserve_official_grouped_sandbox_checkout',args:{p_user:buyer,p_listing:listing,p_quantity:2}}]);
  const creation=st.calls.find(call=>call.params);
  assert.equal(creation.params.line_items[0].quantity,2);
  assert.equal(creation.params.line_items[0].price_data.unit_amount,12000);
  assert.deepEqual(creation.params.metadata,meta);
  assert.deepEqual(creation.params.payment_intent_data,{metadata:meta});
  assert.equal(creation.options.idempotencyKey,flow+'_'+order);
  const bind=st.calls.find(call=>call.bound);
  assert.deepEqual(bind.bound,{stripe_session_id:session});
  assert.deepEqual(bind.predicates.filter(p=>['buyer_id','payment_livemode','official_grouped_sandbox','status'].includes(p[0])),
    [['buyer_id',buyer],['official_grouped_sandbox',true],['payment_livemode',false],['status','pending']]);
});

test('test settlement requires exact scoped Stripe payment, quantity, line items and charge; paid replay is read only',async()=>{
  fixtures();paid();
  assert.deepEqual(await (await request(read)).json(),{status:'paid',quantity:2,amountCents:24000,reconciled:true});
  assert.deepEqual(rpc(),[{name:'complete_official_grouped_sandbox_checkout',args:{...exact,p_intent:intent,p_shipping:null}}]);
  st.calls=[];
  assert.deepEqual(await (await request(read)).json(),{status:'paid',quantity:2,amountCents:24000,reconciled:false});
  assert.deepEqual(rpc(),[]);
  for(const tamper of [
    ()=>{st.session.metadata.qa_listing_id=order;},
    ()=>{st.session.client_reference_id=listing;},
    ()=>{st.session.metadata.order_id='';},
    ()=>{st.items.data[0].quantity=1;},
    ()=>{st.items.data[0].price.unit_amount=24000;},
    ()=>{st.items.has_more=true;},
    ()=>{st.pi.livemode=true;},
    ()=>{st.pi.latest_charge.application_fee_amount=7;},
    ()=>{st.pi.latest_charge.payment_intent='pi_Mismatch';},
    ()=>{st.pi.latest_charge.amount_refunded=1;},
  ]){
    fixtures();paid();tamper();
    assert.equal((await request(read)).status,409);assert.deepEqual(rpc(),[]);
  }
  fixtures();paid();st.order.official_grouped_sandbox=false;
  assert.equal((await request(read)).status,404);assert.deepEqual(rpc(),[]);
});

test('only exact closed unpaid session can release; expire never changes a paid order',async()=>{
  fixtures();st.order.stripe_session_id=session;
  assert.equal((await (await request(read)).json()).status,'pending');
  assert.deepEqual(rpc(),[]);
  assert.equal((await (await request({...read,action:'expire'})).json()).status,'expired');
  assert.deepEqual(rpc(),[{name:'expire_official_grouped_sandbox_checkout',args:exact}]);
  assert.ok(st.calls.includes('stripe expire'));
  fixtures();paid();
  assert.equal((await (await request({...read,action:'expire'})).json()).status,'paid');
  assert.equal(st.calls.includes('stripe expire'),false);
  assert.deepEqual(rpc().map(call=>call.name),['complete_official_grouped_sandbox_checkout']);
});
