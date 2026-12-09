import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOpenSellerOnboarding,openSellerConsent,openSellerPreviewScope} from '../src/lib/soldkicks-open-seller-onboarding.mjs';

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
