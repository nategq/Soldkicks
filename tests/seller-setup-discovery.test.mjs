import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import test from 'node:test';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const actor={id:'8fd9523f-ffae-4eef-8474-f479982fca62',email_confirmed_at:'2026-12-07T00:00:00Z'};
const state={calls:[]};
const sym=Symbol.for('soldkicks.seller-setup-discovery');
globalThis[sym]={
  requireMarketplaceAccess:async (id,trade)=>{assert.equal(id,actor.id);assert.equal(trade,true);state.calls.push('access');if(state.blocked)throw Error('blocked');},
  admin:()=>({from:table=>{
    state.calls.push(table);
    const query={
      select:()=>query,
      eq:(key,value)=>{if(key==='id'||key==='seller_id'||key==='profile_id')assert.equal(value,actor.id);return query;},
      limit:()=>query,
      maybeSingle:async()=>table==='marketplace_profiles'?{data:state.profile}:{data:state.official?{id:'official'}:null},
      then:(resolve,reject)=>Promise.resolve({error:state.missingLedger?Error('missing'):null}).then(resolve,reject),
    };
    return query;
  }}),
};
const wire='data:text/javascript,'+encodeURIComponent(`export const {requireMarketplaceAccess,admin}=globalThis[Symbol.for('soldkicks.seller-setup-discovery')];`);
const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier==='@/lib/server')return {shortCircuit:true,url:wire};
  if(specifier==='@/lib/soldkicks-live-seller-onboarding-pilot.mjs')
    return {shortCircuit:true,url:new URL('../src/lib/soldkicks-live-seller-onboarding-pilot.mjs',import.meta.url).href};
  return next(specifier,context);
}});
let canShowPrivateSellerSetup;
try{({canShowPrivateSellerSetup}=await import('../src/lib/seller-setup-entry.ts'));}
finally{hooks.deregister();}
const environment={
  VERCEL_ENV:'production',STRIPE_MODE:'test',NEXT_PUBLIC_APP_URL:'https://soldkicks.com',
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_PILOT:'enabled',SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE:actor.id,
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY:'rk_live_'+randomBytes(16).toString('hex'),
};

test('private seller shortcut appears only for the configured, eligible separate profile with a reachable pilot ledger',async()=>{
  const prev={...process.env};Object.assign(process.env,environment);
  try{
    Object.assign(state,{profile:{id:actor.id,stripe_account_id:null},calls:[]});
    assert.equal(await canShowPrivateSellerSetup({...actor,id:'other-profile'}),false);
    assert.equal(await canShowPrivateSellerSetup({...actor,email_confirmed_at:null}),false);
    process.env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PILOT='disabled';
    assert.equal(await canShowPrivateSellerSetup(actor),false);
    assert.deepEqual(state.calls,[]);
    Object.assign(process.env,environment);
    assert.equal(await canShowPrivateSellerSetup(actor),true);
    assert.deepEqual(state.calls,['access','marketplace_profiles','sneaker_listings','soldkicks_live_direct_seller_pilot']);
    state.missingLedger=true;assert.equal(await canShowPrivateSellerSetup(actor),false);
    state.missingLedger=false;state.official=true;assert.equal(await canShowPrivateSellerSetup(actor),false);
    state.official=false;state.profile.stripe_account_id='acct_already_linked';
    assert.equal(await canShowPrivateSellerSetup(actor),false);
    state.profile.stripe_account_id=null;state.blocked=true;
    assert.equal(await canShowPrivateSellerSetup(actor),false);
  }finally{
    for(const key of Object.keys(environment)){if(prev[key]===undefined)delete process.env[key];else process.env[key]=prev[key];}
  }
});

test('production dashboards distinguish existing profiles and only link to private setup after the server check',()=>{
  const panel=read('../src/components/SellerSetupStatus.tsx');
  const orders=read('../src/app/sell/page.tsx');
  const profile=read('../src/app/profile/page.tsx');
  const form=read('../src/app/profile/stripe-seller-pilot/seller-pilot-form.tsx');
  assert.match(panel,/\{privateSetup\?<Link[^>]+href=\{liveSellerPilotEntryPath\}>Complete Seller Setup/);
  assert.match(panel,/existing SoldKicks seller profile is still available/);
  assert.match(panel,/not enabled yet/);
  assert.match(orders,/onboardingOpen&&\(access==='verified'\?<PayoutButton/);
  assert.match(profile,/canShowPrivateSellerSetup\(user\)/);
  assert.match(form,/role="status"/);
  assert.match(form,/status==='not_started'\|\|\(status==='requirements_pending'&&tasks.length>0\)/);
  assert.match(form,/disabled=\{!consented\|\|pending\|\|refreshing\}/);
  assert.doesNotMatch(profile+orders,/awaiting Stripe|after Stripe Connect approval|pending Stripe Connect approval/i);
});

test('the production homepage distinguishes seller readiness from approved platform access',()=>{
  const home=read('../src/app/page.tsx');
  assert.match(home,/Public seller onboarding and independent checkout are not open yet/);
  assert.doesNotMatch(home,/awaiting Stripe Connect approval|pending Stripe Connect approval/i);
});
