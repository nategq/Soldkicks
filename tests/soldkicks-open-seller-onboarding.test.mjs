import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOpenSellerOnboarding,openSellerConsent,openSellerLiveScope,openSellerPreviewScope} from '../src/lib/soldkicks-open-seller-onboarding.mjs';

const [sellerA,sellerB,attemptA,attemptB]=[1,2,3,4].map(n=>`${n}0000000-0000-4000-8000-000000000000`);
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-open-seller-auctions',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
  VERCEL_URL:'soldkicks-a1b2c3d4-extra-a4a9.vercel.app',
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',STRIPE_MODE:'test',SOLDKICKS_OPEN_SELLER_ONBOARDING:'enabled',
  SOLDKICKS_OPEN_SELLER_SANDBOX_KEY:'rk_test_'+'A'.repeat(24),SOLDKICKS_OPEN_SELLER_SANDBOX_PROFILES:sellerA+','+sellerB};
const scope=openSellerPreviewScope(env);
const url=scope.origin+'/api/stripe/open-seller-auctions';
const req=(method='POST',body={consent:openSellerConsent,country:'US'},origin=scope.origin)=>new Request(url,{method,
  headers:{origin,'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});

function fixture(){
  const calls=[],rows=new Map(),accounts=new Map(),replays=new Map();
  let actor=sellerA,allowed=true,verified=true,linkHost='connect.stripe.com';
  const run=buildOpenSellerOnboarding({scope,
    viewer:async()=>({id:actor,emailVerified:verified,isAnonymous:false}),
    mayEnroll:async()=>allowed,
    now:()=>Date.parse('2026-12-09T12:05:00Z'),
    db:{get:async id=>rows.get(id)??{sellerId:id,state:'not_enrolled'},
      reserve:async id=>{
        calls.push(['reserve',id]);if(rows.has(id))return rows.get(id);
        const row={sellerId:id,requestKey:id===sellerA?attemptA:attemptB,state:'reserved',
          accountId:null,reservedAt:'2026-12-09T12:00:00Z'};
        rows.set(id,row);return row;
      },
      bind:async(id,requestKey,accountId)=>{
        calls.push(['bind',id,requestKey,accountId]);const r=rows.get(id);
        if(!r||r.requestKey!==requestKey||r.state==='bound'&&r.accountId!==accountId)return false;
        rows.set(id,{...r,state:'bound',accountId});return true;
      },
    },
    stripe:{
      accounts:{
        retrieve:async id=>{calls.push(['read',id]);return id?accounts.get(id):{id:'acct_1UhOA1LgC2aFSiLC'};},
        create:async(p,o)=>{
          calls.push(['create',p.metadata.profile_id,o.idempotencyKey]);
          if(replays.has(o.idempotencyKey))return replays.get(o.idempotencyKey);
          const a={...p,id:p.metadata.profile_id===sellerA?'acct_TestSellerA':'acct_TestSellerB',livemode:false};
          accounts.set(a.id,a);replays.set(o.idempotencyKey,a);return a;
        },
      },
      accountLinks:{create:async p=>{calls.push(['link',p]);return {url:'https://'+linkHost+'/setup/test-order'};}},
    }
  });
  return {run,calls,rows,accounts,use:id=>{actor=id;},deny:()=>{allowed=false;},
    unverify:()=>{verified=false;},badLink:()=>{linkHost='unsafe.example.test';}};
}

test('real Next route defaults off; only scoped Preview can potentially open',async()=>{
  for(const drift of [{VERCEL_ENV:'production'},{SOLDKICKS_OPEN_SELLER_ONBOARDING:undefined},
    {VERCEL_GIT_COMMIT_REF:'main'},{STRIPE_MODE:'live'},{SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'live'},
    {NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
    {SOLDKICKS_OPEN_SELLER_SANDBOX_KEY:'rk_live_'+'B'.repeat(24)}])
    assert.equal(openSellerPreviewScope({...env,...drift}),null);
  const actual=await import('../src/app/api/stripe/open-seller-auctions/route.ts');
  for(const [handler,method] of [[actual.GET,'GET'],[actual.POST,'POST']]){
    const r=await handler(req(method));assert.equal(r.status,404);
    assert.equal(r.headers.get('cache-control'),'private, no-store');
  }
});
test('signed Preview actors cannot inject scope and GET never creates links or accounts',async()=>{
  const f=fixture();
  assert.equal((await f.run(req('POST',undefined,'https://wrong.example.test'))).status,404);
  assert.equal((await f.run(req('POST',{consent:openSellerConsent,country:'US',accountId:'acct_other'}))).status,400);
  assert.deepEqual(await (await f.run(req('GET'))).json(),{state:'not_started'});
  assert.deepEqual(f.calls,[]);
  f.unverify();
  assert.equal((await f.run(req())).status,404);
  assert.deepEqual(f.calls,[]);
});
test('two sellers get separate immutable accounts; replay resumes without duplicate creation',async()=>{
  const f=fixture();
  assert.equal((await f.run(req())).status,200);
  assert.equal((await f.run(req())).status,200);
  f.use(sellerB);assert.equal((await f.run(req())).status,200);
  const creates=f.calls.filter(a=>a[0]==='create'),links=f.calls.filter(a=>a[0]==='link');
  assert.equal(creates.length,2);
  assert.notEqual(creates[0][2],creates[1][2]);
  assert.deepEqual(links.map(a=>a[1].account),['acct_TestSellerA','acct_TestSellerA','acct_TestSellerB']);
  assert.equal(links[0][1].refresh_url,scope.origin+'/sell/auction-onboarding?resume=1');
  assert.equal(links[0][1].return_url,scope.origin+'/sell/auction-onboarding?returned=1');
  assert.equal((await f.run(req('GET'))).headers.get('referrer-policy'),'no-referrer');
  assert.equal(f.calls.filter(a=>a[0]==='link').length,3);
});
test('unknown existing accounts, old reservations, mismatched metadata and off-site URLs also fail closed',async()=>{
  const old=fixture();
  old.rows.set(sellerA,{sellerId:sellerA,state:'reserved',requestKey:attemptA,accountId:null,reservedAt:'2026-12-09T10:00:00Z'});
  assert.equal((await old.run(req())).status,409);
  assert.equal(old.calls.some(a=>a[0]==='create'),false);
  const existing=fixture();
  existing.rows.set(sellerA,{sellerId:sellerA,state:'existing_connection_review'});
  assert.equal((await existing.run(req())).status,409);
  assert.equal(existing.calls.some(a=>a[0]==='create'),false);
  const unexpected=fixture();
  unexpected.badLink();
  assert.equal((await unexpected.run(req())).status,503);
  unexpected.accounts.get('acct_TestSellerA').metadata.profile_id=sellerB;
  assert.equal((await unexpected.run(req())).status,409);
  assert.equal(unexpected.calls.filter(a=>a[0]==='link').length,1);
});

const liveEnv={VERCEL_ENV:'production',STRIPE_MODE:'test',NEXT_PUBLIC_APP_URL:'https://soldkicks.com',
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',SOLDKICKS_OPEN_SELLER_LIVE_ONBOARDING:'enabled',
  SOLDKICKS_OPEN_SELLER_LIVE_KEY:'rk_live_'+'S'.repeat(24)};
const livePlatform='acct_1UhWcfL3kS8Xmdg8';
const liveConnected='acct_TestFixtureLiveA';
const liveScope=openSellerLiveScope(liveEnv);
const liveReq=(method='POST',body={consent:openSellerConsent,country:'US'})=>new Request(liveScope.origin+'/api/stripe/open-seller-auctions',{
  method,headers:{origin:liveScope.origin,'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});

function live(overrides={}){
  const calls=[];
  let row={sellerId:sellerA,state:'not_enrolled'};
  const original={type:'standard',id:liveConnected,country:'US',livemode:true,charges_enabled:true,payouts_enabled:true,details_submitted:true,
    capabilities:{card_payments:'active',transfers:'active'},metadata:{profile_id:sellerA,soldkicks_direct_scope:openSellerConsent},
    controller:{stripe_dashboard:{type:'full'},fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe'},
    requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]}};
  const a={...original,...overrides.account};
  const db={get:async()=>row,
    reserve:async id=>{calls.push(['reserve',id]);
      if(row.state==='not_enrolled')row={sellerId:id,requestKey:attemptA,reservedAt:'2026-12-09T12:00:00Z',state:'reserved',accountId:null};
      return row;},
    bind:async(id,key,accountId)=>{calls.push(['bind',id,key,accountId]);row={...row,state:'bound',accountId};return true;},
    attest:async(id,accountId,eligible)=>{calls.push(['attest',id,accountId,eligible]);return true;},
  };
  const run=buildOpenSellerOnboarding({scope:liveScope,viewer:async()=>({id:overrides.actor??sellerA,emailVerified:true,isAnonymous:false}),
    mayEnroll:async()=>true,now:()=>Date.parse('2026-12-09T12:05:00Z'),db,
    stripe:{accounts:{
      retrieve:async id=>id?a:{id:overrides.platform??livePlatform,charges_enabled:true,payouts_enabled:true},
      create:async(p,o)=>{calls.push(['create',p.metadata.profile_id,o.idempotencyKey]);return a;}},
    accountLinks:{create:async p=>{calls.push(['link',p]);return {url:'https://connect.stripe.com/setup/example'};}}},
  });
  return {calls,run,set:x=>{row=x;}};
}
test('live Seller Setup requires independent restricted key and exact production environment; Sandbox gate remains independent',()=>{
  assert.ok(liveScope?.livemode);
  for(const bad of [{SOLDKICKS_OPEN_SELLER_LIVE_ONBOARDING:undefined},{STRIPE_MODE:'live'},{VERCEL_ENV:'preview'},
    {NEXT_PUBLIC_APP_URL:'https://www.soldkicks.com'},{NEXT_PUBLIC_SUPABASE_URL:env.NEXT_PUBLIC_SUPABASE_URL},
    {SOLDKICKS_OPEN_SELLER_LIVE_KEY:env.SOLDKICKS_OPEN_SELLER_SANDBOX_KEY},
    {SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY:liveEnv.SOLDKICKS_OPEN_SELLER_LIVE_KEY}])
    assert.equal(openSellerLiveScope({...liveEnv,...bad}),null);
});
test('live setup reserves once, binds only the returned account, and status action never creates or relinks',async()=>{
  const f=live();
  assert.deepEqual(await (await f.run(liveReq('GET'))).json(),{state:'not_started'});
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(await (await f.run(liveReq('POST',{action:'verify'}))).json(),{state:'not_started'});
  assert.deepEqual(f.calls,[]);
  assert.equal((await f.run(liveReq())).status,200);
  assert.equal((await f.run(liveReq())).status,200);
  assert.equal(f.calls.filter(x=>x[0]==='create').length,1);
  assert.equal(f.calls.find(x=>x[0]==='create')[2],'sk-open-seller-onboarding-live-v1-'+sellerA+'-'+attemptA);
  assert.deepEqual(await (await f.run(liveReq('POST',{action:'verify'}))).json(),{state:'stripe_ready'});
  assert.deepEqual(f.calls.at(-1),['attest',sellerA,liveConnected,true]);
  assert.equal(f.calls.some(x=>x[0]==='link'),false);
});
test('live pilot identities, existing connections, and wrong provider metadata never create an alternate binding',async()=>{
  for(const x of ['f15640dd-29a2-41d7-b095-53af68694072','9ed2292f-23c8-45e7-befd-1af15b9d43f6']){
    const f=live({actor:x});
    assert.equal((await f.run(liveReq())).status,404);assert.deepEqual(f.calls,[]);
  }
  const existing=live();
  existing.set({sellerId:sellerA,state:'existing_connection_review'});
  assert.equal((await existing.run(liveReq())).status,409);assert.deepEqual(existing.calls,[]);
  const wrong=live({platform:'acct_Unexpected'});
  assert.equal((await wrong.run(liveReq())).status,404);assert.equal(wrong.calls.some(x=>x[0]==='create'),false);
  const wrongMode=live({account:{livemode:false}});
  wrongMode.set({sellerId:sellerA,state:'bound',accountId:liveConnected,requestKey:attemptA});
  assert.equal((await wrongMode.run(liveReq('POST',{action:'verify'}))).status,409);
  assert.deepEqual(wrongMode.calls,[]);
});

test('a historical Sandbox fixture is read-only, exact and cannot route a second account',async()=>{
  const sellerId='19ea7346-52ca-45c4-a575-f898fd04ed5d',accountId='acct_1Ujk8ALgC2nAxcaz';
  const isolated=openSellerPreviewScope({...env,SOLDKICKS_OPEN_SELLER_SANDBOX_PROFILES:sellerId+','+sellerB});
  const calls=[];
  let actor=sellerId,mapped=accountId,platform='acct_1UhOA1LgC2aFSiLC',livemode=false,type='none',dashboard='full';
  let oldTag='soldkicks_sandbox_direct_onboarding_v1';
  const deny=()=>{calls.push('unexpected_write');throw Error('unexpected_write');};
  const run=buildOpenSellerOnboarding({scope:isolated,
    viewer:async()=>({id:actor,emailVerified:true,isAnonymous:false}),
    mayEnroll:async()=>true,
    db:{get:async()=>({sellerId:actor,accountId:mapped,state:'existing_test_binding'}),reserve:deny,bind:deny,attestHistorical:async (name,args)=>{calls.push([name,args]);return true;}},
    stripe:{accounts:{retrieve:async id=>{
      calls.push(id);
      if(!id)return {id:platform,livemode:false};
      return {id,livemode,country:'US',type,charges_enabled:true,payouts_enabled:true,details_submitted:true,
        controller:{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:dashboard}},
        metadata:{profile_id:sellerId,soldkicks_onboarding_scope:oldTag},
        capabilities:{card_payments:'active',transfers:'active'},
        requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]}};
    },create:deny},accountLinks:{create:deny}},
  });
  assert.deepEqual(await (await run(req('GET'))).json(),{state:'stripe_ready'});
  assert.deepEqual(await (await run(req())).json(),{state:'stripe_ready'});
  assert.deepEqual(calls,[null,accountId,null,accountId]);
  mapped='acct_UnknownSandboxB';
  assert.equal((await run(req('GET'))).status,409);
  mapped=accountId;actor=sellerB;
  assert.equal((await run(req('GET'))).status,409);
  assert.equal(calls.length,4);
  actor=sellerId;livemode=true;
  assert.equal((await run(req('GET'))).status,409);
  platform='acct_1UhWcfL3kS8Xmdg8';
  assert.equal((await run(req('GET'))).status,404);
  platform='acct_1UhOA1LgC2aFSiLC';livemode=false;type='express';
  assert.equal((await run(req('GET'))).status,409);
  type='none';dashboard='express';
  assert.equal((await run(req('GET'))).status,409);
  type='standard';dashboard='full';
  assert.deepEqual(await (await run(req('GET'))).json(),{state:'stripe_ready'});
  const attest=()=>run(req('POST',{action:'attest_test_fixture'}));
  oldTag=undefined;
  assert.equal((await attest()).status,409);
  oldTag='soldkicks_sandbox_direct_onboarding_v1';
  assert.deepEqual(await (await attest()).json(),{state:'stripe_ready'});
  assert.deepEqual(calls.at(-1),['soldkicks_auction_multi_test_attest_historical_seller',{
    p_actor:sellerId,p_account:accountId,p_platform:platform,p_origin:scope.origin,p_provider_profile:sellerId,p_provider_mode:'test',
  }]);
  oldTag='conflicting_test_tag';
  assert.equal((await attest()).status,409);
  assert.equal(calls.filter(x=>Array.isArray(x)).length,1);
  assert.equal(calls.includes('unexpected_write'),false);
});

test('shared restricted key admits only the two dedicated Sandbox fixtures and cannot start onboarding',async()=>{
  const {dedicatedSellerFixtures}=await import('../src/lib/soldkicks-sandbox-dedicated-sellers.mjs');
  const ids=dedicatedSellerFixtures.map(f=>f.sellerId);
  const settings={...env,SOLDKICKS_OPEN_SELLER_SANDBOX_KEY:undefined,
    SOLDKICKS_OPEN_SELLER_SANDBOX_PROFILES:ids.join(','),
    SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX:'enabled',
    SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:'acct_1UhOA1LgC2aFSiLC',
    SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY:'rk_test_'+'C'.repeat(24)};
  const existing=openSellerPreviewScope(settings);
  assert.equal(existing.existingFixturesOnly,true);
  for(const bad of [{SOLDKICKS_OPEN_SELLER_SANDBOX_PROFILES:[ids[0],sellerB].join(',')},
    {SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:'acct_1UhWcfL3kS8Xmdg8'},
    {VERCEL_ENV:'production'},{SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY:'rk_live_'+'C'.repeat(24)}])
    assert.equal(openSellerPreviewScope({...settings,...bad}),null);
  let touched=0;
  const unexpected=async()=>{touched++;throw Error('not allowed');};
  const run=buildOpenSellerOnboarding({scope:existing,
    viewer:async()=>({id:ids[0],emailVerified:true,isAnonymous:false}),mayEnroll:async()=>true,
    db:{get:async()=>({sellerId:ids[0],state:'not_enrolled'}),reserve:unexpected,bind:unexpected},
    stripe:{accounts:{retrieve:unexpected,create:unexpected},accountLinks:{create:unexpected}}});
  assert.equal((await run(req())).status,404);
  assert.equal(touched,0);
});
