import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOpenSellerOnboarding,openSellerConsent,openSellerLiveScope} from '../src/lib/soldkicks-open-seller-onboarding.mjs';
import {verifiedIndependentLiveHost} from '../src/lib/soldkicks-multi-seller-auction-live-browser.mjs';

const origin='https://soldkicks.com',ref='aloahvgxogdhyflipppr',platform='acct_1UhWcfL3kS8Xmdg8';
const actor='70000000-0000-4000-8000-000000000001',other='70000000-0000-4000-8000-000000000002',attempt='70000000-0000-4000-8000-000000000003';
const id='acct_LocalEntitlementFixture',sha='9'.repeat(40);
// Inputs only exercise the local production-shaped contract; neither mock performs a network request.
const env={VERCEL_ENV:'production',VERCEL_GIT_COMMIT_SHA:sha,STRIPE_MODE:'test',NEXT_PUBLIC_APP_URL:origin,
  NEXT_PUBLIC_SUPABASE_URL:'https://'+ref+'.supabase.co',SOLDKICKS_OPEN_SELLER_LIVE_ONBOARDING:'enabled',
  SOLDKICKS_OPEN_SELLER_LIVE_KEY:'rk_live_'+'x'.repeat(24),SOLDKICKS_MULTI_SELLER_AUCTION_BUYER_KEY:'rk_live_'+'y'.repeat(24),
  SOLDKICKS_MULTI_SELLER_AUCTION_BROWSER:'approved',SOLDKICKS_MULTI_SELLER_AUCTION_ROOM_FENCE:'installed',
  SOLDKICKS_MULTI_SELLER_AUCTION_RUNTIME:'approved',SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT:'drain',
  SOLDKICKS_MULTI_SELLER_AUCTION_HOLD_CLEANUP:'approved'};

test('an ordinary seller needs a fresh eligible account bound by canonical onboarding before hosting',async()=>{
  let row={sellerId:actor,state:'not_enrolled'},acct,eligibility=false,tradeAllowed=true,attestedSha=sha,createCount=0,readCount=0;
  const stripe={accounts:{
    retrieve:async key=>{readCount++;return !key?{id:platform,livemode:true,charges_enabled:true,payouts_enabled:true}:key===id?acct:null;},
    create:async p=>{createCount++;acct={...p,id,type:'standard',country:'US',livemode:true,details_submitted:false,
      charges_enabled:false,payouts_enabled:false,requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]},
      capabilities:{card_payments:'inactive',transfers:'inactive'}};return acct;}},
    accountLinks:{create:async()=>({url:'https://connect.stripe.com/setup/fixture'})}};
  const db={
    get:async a=>a===actor?row:null,
    reserve:async (a,consent)=>{
      assert.equal(a,actor);assert.equal(consent,openSellerConsent);
      if(row.state==='not_enrolled')row={sellerId:actor,state:'reserved',requestKey:attempt,accountId:null,reservedAt:'2026-12-12T12:00:00Z'};
      return row;},
    bind:async (a,token,accountId)=>{
      assert.deepEqual([a,token,accountId],[actor,attempt,id]);row={...row,state:'bound',accountId};return true;},
    attest:async(a,accountId,ready)=>{if(a!==actor||accountId!==row.accountId)return false;eligibility=ready;return true;}};
  const run=buildOpenSellerOnboarding({scope:openSellerLiveScope(env),
    viewer:async()=>({id:actor,emailVerified:true,isAnonymous:false}),mayEnroll:async a=>a===actor,
    db,stripe,now:()=>Date.parse('2026-12-12T12:01:00Z')});
  const post=body=>run(new Request(origin+'/api/stripe/open-seller-auctions',{method:'POST',
    headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)}));
  const viewer={id:actor,email_confirmed_at:'2026-12-12',is_anonymous:false};
  const host=(user=viewer,override={})=>verifiedIndependentLiveHost({
    env:{...env,...override},user,makeStripe:()=>stripe,rpc:async(name,p)=>{
      switch(name){
        case 'soldkicks_auction_multi_live_assert_scope':
          return {state:'multi_seller_runtime_verified',databaseRef:ref,purpose:'browser',deploymentSha:attestedSha};
        case 'soldkicks_auction_read_multi_seller_binding':
          return p.p_actor===actor&&row.state==='bound'?{sellerId:actor,kind:'independent',scope:openSellerConsent,tradeAllowed,accountId:row.accountId}:null;
        case 'soldkicks_auction_record_multi_seller_eligibility':return db.attest(p.p_actor,p.p_account,p.p_eligible);
        default:throw Error('unexpected RPC');
      }
    }});
  assert.equal(await host(),false);assert.equal(readCount,0);
  assert.equal((await(await post({consent:openSellerConsent,country:'US'})).json()).state,'requirements_pending');
  assert.equal(await host(),false);
  Object.assign(acct,{details_submitted:true,charges_enabled:true,payouts_enabled:true,
    capabilities:{card_payments:'active',transfers:'active'}});
  assert.equal((await(await post({action:'verify'})).json()).state,'stripe_ready');
  assert.equal(eligibility,true);
  assert.equal(await host(),true);assert.equal(createCount,1);
  assert.equal(await host({...viewer,id:other}),false);
  assert.equal(await host({...viewer,email_confirmed_at:null}),false);
  assert.equal(await host(viewer,{VERCEL_ENV:'preview'}),false);
  tradeAllowed=false;assert.equal(await host(),false);tradeAllowed=true;
  acct.metadata={...acct.metadata,profile_id:other};assert.equal(await host(),false);
  acct.metadata={...acct.metadata,profile_id:actor};acct.payouts_enabled=false;assert.equal(await host(),false);
  acct.payouts_enabled=true;attestedSha='8'.repeat(40);assert.equal(await host(),false);
});
