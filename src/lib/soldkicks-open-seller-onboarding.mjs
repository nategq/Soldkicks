import {dedicatedSellerFixture,dedicatedSellerFixtures} from './soldkicks-sandbox-dedicated-sellers.mjs';
const scopeMarker='soldkicks_live_direct_marketplace_v1';
const sandboxPlatform='acct_1UhOA1LgC2aFSiLC';
const livePlatform='acct_1UhWcfL3kS8Xmdg8';
const pilotActors=['f15640dd-29a2-41d7-b095-53af68694072','9ed2292f-23c8-45e7-befd-1af15b9d43f6'];
const branch='soldkicks-open-seller-auctions';
const endpoint='/api/stripe/open-seller-auctions';
const page='/sell/auction-onboarding';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const account=x=>typeof x==='string'&&/^acct_[A-Za-z0-9]{4,120}$/.test(x)&&![sandboxPlatform,livePlatform].includes(x);
const privateHeaders={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','Vary':'Origin, Cookie, Sec-Fetch-Site'};
const response=(state,status=200,extras={})=>Response.json({state,...extras},{status,headers:privateHeaders});
export const openSellerConsent=scopeMarker;
const replayMs=30*60*1000;
const scopes=new WeakSet();

export function openSellerPreviewScope(env=process.env){
  const host=env.VERCEL_URL;
  const ids=env.SOLDKICKS_OPEN_SELLER_SANDBOX_PROFILES?.split(',')??[];
  const existingFixturesOnly=env.SOLDKICKS_OPEN_SELLER_SANDBOX_KEY===undefined;
  if(existingFixturesOnly&&(
    env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX!=='enabled'||
    env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM!==sandboxPlatform||
    ids.length!==dedicatedSellerFixtures.length||!dedicatedSellerFixtures.every(f=>ids.includes(f.sellerId))))return null;
  const key=existingFixturesOnly?env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY:env.SOLDKICKS_OPEN_SELLER_SANDBOX_KEY;
  if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!==branch||
    !/^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA??'')||!/^soldkicks-[a-z0-9]{8,12}-extra-a4a9\.vercel\.app$/.test(host??'')||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://uorfkmptxsgwdkezacyc.supabase.co'||env.STRIPE_MODE!=='test'||
    env.SOLDKICKS_OPEN_SELLER_ONBOARDING!=='enabled'||!/^rk_test_[A-Za-z0-9]{16,}$/.test(key??'')||
    [env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_CONNECT_SANDBOX_KEY,
      env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY].includes(key)||
    env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY==='approved'||env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='live'||
    env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE==='drain'||
    ids.length<1||ids.length>10||new Set(ids).size!==ids.length||!ids.every(id=>uuid(id)&&!pilotActors.includes(id)))return null;
  const ctx=Object.freeze({origin:'https://'+host,key,platform:sandboxPlatform,livemode:false,existingFixturesOnly,profiles:Object.freeze(ids),excluded:Object.freeze([])});
  scopes.add(ctx);return ctx;
}
export function openSellerLiveScope(env=process.env){
  const key=env.SOLDKICKS_OPEN_SELLER_LIVE_KEY;
  if(env.VERCEL_ENV!=='production'||env.STRIPE_MODE!=='test'||
    env.NEXT_PUBLIC_APP_URL!=='https://soldkicks.com'||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://aloahvgxogdhyflipppr.supabase.co'||
    env.SOLDKICKS_OPEN_SELLER_LIVE_ONBOARDING!=='enabled'||!/^rk_live_[A-Za-z0-9]{16,}$/.test(key??'')||
    Object.entries(env).some(([k,v])=>k!=='SOLDKICKS_OPEN_SELLER_LIVE_KEY'&&v===key))return null;
  // Keep every separately authorized pilot path independent, even before it
  // has a binding in the sibling ledger. No email-based authorization.
  const excluded=Object.freeze([...new Set([...pilotActors,env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE,
    env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_PROFILE,env.SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE].filter(uuid))]);
  const ctx=Object.freeze({origin:'https://soldkicks.com',key,platform:livePlatform,livemode:true,
    profiles:Object.freeze([]),excluded});
  scopes.add(ctx);return ctx;
}
export const openSellerOnboardingScope=(env=process.env)=>openSellerLiveScope(env)??openSellerPreviewScope(env);
export const openSellerOnboardingActor=(scope,id)=>scopes.has(scope)&&uuid(id)&&
  (scope.livemode?!scope.excluded.includes(id):scope.profiles.includes(id));
export const openSellerPreviewActor=(scope,id)=>scopes.has(scope)&&!scope.livemode&&openSellerOnboardingActor(scope,id);

const sellerAccountParams=id=>({country:'US',controller:{
  fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'},
},capabilities:{card_payments:{requested:true},transfers:{requested:true}},metadata:{
  profile_id:id,soldkicks_direct_scope:scopeMarker,
}});
function exactAccount(a,id,actor,live,existingFixture=false){
  const fixture=existingFixture?dedicatedSellerFixture(actor,id):null;
  return account(a?.id)&&(live||id!=='acct_1UhZiHLXC9a8QD9m')&&a.id===id&&(a.livemode===undefined||a.livemode===live)&&a.country==='US'&&
    a.metadata?.profile_id===actor&&(existingFixture
      ? !live&&fixture&&a.metadata?.soldkicks_onboarding_scope===fixture.marker&&
        a.metadata?.soldkicks_direct_scope===undefined
      : a.metadata?.soldkicks_direct_scope===scopeMarker)&&
    a.controller?.fees?.payer==='account'&&a.controller?.losses?.payments==='stripe'&&
    a.controller?.requirement_collection==='stripe'&&a.controller?.stripe_dashboard?.type==='full';
}
function eligible(a,previewControllerAccount=false){
  return (a.type==='standard'||previewControllerAccount&&a.type==='none')&&a.charges_enabled===true&&a.payouts_enabled===true&&a.details_submitted===true&&
    a.capabilities?.card_payments==='active'&&a.capabilities?.transfers==='active'&&a.requirements?.disabled_reason===null&&
    ['currently_due','past_due','pending_verification'].every(k=>Array.isArray(a.requirements[k])&&a.requirements[k].length===0);
}
// A controller-created v1 account can report type "none". This is accepted
// only for the exact preexisting Sandbox fixture, after testing the complete
// Standard-style responsibilities and original onboarding metadata.
export function isExistingOpenSellerSandboxFixtureReady({scope,actor,row,platform,connected}={}){
  return scopes.has(scope)&&scope.livemode===false&&scope.platform===sandboxPlatform&&
    openSellerOnboardingActor(scope,actor)&&row?.sellerId===actor&&row.state==='existing_test_binding'&&
    dedicatedSellerFixture(actor,row.accountId)!==null&&
    platform?.id===sandboxPlatform&&(platform.livemode===undefined||platform.livemode===false)&&
    exactAccount(connected,row.accountId,actor,false,true)&&eligible(connected,true);
}
// No browser account identifier or generic adapter can authorize the historical
// mapping. Call with the protected exact Sandbox scope and verified actor.
export async function attestExistingOpenSellerSandboxFixture({scope,actor,readBinding,stripe,rpc}={}){
  const sandboxFixture=dedicatedSellerFixtures.find(f=>f.sellerId===actor);
  if(!scopes.has(scope)||scope.livemode||!sandboxFixture||
     !openSellerOnboardingActor(scope,actor)||typeof readBinding!=='function'||typeof rpc!=='function')return false;
  try{
    const row=await readBinding(actor);
    if(row?.sellerId!==actor||row.state!=='existing_test_binding'||row.accountId!==sandboxFixture.accountId)return false;
    const platform=await stripe.accounts.retrieve(null);
    if(platform?.id!==sandboxPlatform||(platform.livemode!==undefined&&platform.livemode!==false))return false;
    const connected=await stripe.accounts.retrieve(sandboxFixture.accountId);
    if(!isExistingOpenSellerSandboxFixtureReady({scope,actor,row,platform,connected}))return false;
    return await rpc('soldkicks_auction_multi_test_attest_historical_seller',{
      p_actor:actor,p_account:sandboxFixture.accountId,p_platform:scope.platform,p_origin:scope.origin,
      p_provider_profile:connected.metadata.profile_id,p_provider_mode:'test',
    })===true;
  }catch{return false;}
}
function linkUrl(value){
  try{const u=new URL(value);return u.origin==='https://connect.stripe.com'&&!u.username&&!u.password&&
    u.pathname.startsWith('/setup/')?u.href:null;}catch{return null;}
}
async function operation(request,live){
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??''))return false;
  const reader=request.body?.getReader();if(!reader)return false;
  let raw='',size=0;const decoder=new TextDecoder('utf-8',{fatal:true});
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>512){await reader.cancel();return false;}raw+=decoder.decode(value,{stream:true});}
    const x=JSON.parse(raw+decoder.decode());
    if(x&&Object.keys(x).sort().join(',')==='consent,country'&&x.consent===openSellerConsent&&x.country==='US')return 'setup';
    if(!x||Object.keys(x).join(',')!=='action')return null;
    if(live)return x.action==='verify'?'verify':null;
    return x.action==='attest_test_fixture'?'attest_test_fixture':null;
  }catch{return false;}finally{reader.releaseLock();}
}

/** @param {{scope?: object|null,viewer?: () => Promise<unknown>,mayEnroll?: (actorId:string) => Promise<boolean>,
 * db?: object,stripe?: object,now?: () => number}} [ports] */
export function buildOpenSellerOnboarding({scope,viewer,mayEnroll,db,stripe,now=Date.now}={}){
  const enabled=scopes.has(scope)&&[viewer,mayEnroll,db?.get,db?.reserve,db?.bind,stripe?.accounts?.retrieve,
    stripe?.accounts?.create,stripe?.accountLinks?.create,...(scope?.livemode?[db?.attest]:[])].every(f=>typeof f==='function');
  return async request=>{
    if(!enabled)return response('unavailable',404);
    const u=new URL(request.url),o=request.headers.get('origin');
    if(u.origin!==scope.origin||u.pathname!==endpoint||u.search||
       !['GET','POST'].includes(request.method)||o&&o!==scope.origin||
       request.method==='POST'&&o!==scope.origin||
       ![null,'same-origin'].includes(request.headers.get('sec-fetch-site')))return response('unavailable',404);
    try{
      const user=await viewer();
      if(!openSellerOnboardingActor(scope,user?.id)||user.emailVerified!==true||user.isAnonymous!==false||
         await mayEnroll(user.id)!==true)return response('unavailable',404);
      const actor=user.id;
      const op=request.method==='POST'?await operation(request,scope.livemode):'read';
      if(!op)return response('consent_required',400);
      if(op==='attest_test_fixture')return (await attestExistingOpenSellerSandboxFixture({scope,actor,
        readBinding:db.get,stripe,rpc:db.attestHistorical}))?response('stripe_ready'):response('unavailable',409);
      const creating=op==='setup';
      let row=await db.get(actor);
      if(scope.existingFixturesOnly&&row?.state!=='existing_test_binding')return response('unavailable',404);
      if(row?.state==='not_enrolled'&&row.sellerId===actor&&!creating)return response('not_started');
      if(row?.sellerId!==actor)return response('unavailable',404);
      if(row.state==='existing_test_binding'){
        if(scope.livemode||!dedicatedSellerFixture(actor,row.accountId))
          return response('existing_connection_review',409);
        const platform=await stripe.accounts.retrieve(null);
        if(platform?.id!==sandboxPlatform||(platform.livemode!==undefined&&platform.livemode!==false))
          return response('unavailable',404);
        const existing=await stripe.accounts.retrieve(row.accountId);
        // This bridge is read only: never create, rebind, or reopen onboarding on the historical account.
        return isExistingOpenSellerSandboxFixtureReady({scope,actor,row,platform,connected:existing})
          ?response('stripe_ready'):response('existing_connection_review',409);
      }
      if(creating&&['not_enrolled','reserved','bound'].includes(row.state)){
        const reserved=await db.reserve(actor,openSellerConsent);
        if(reserved?.sellerId!==actor)return response('unavailable',404);
        row=reserved;
      }
      if(row.state==='existing_connection_review')return response('existing_connection_review',409);
      if(row.state==='reservation_review')return response('reconciliation_required',409);
      if(row.state==='reserved'&&!creating)return response('not_started');
      if(!['reserved','bound'].includes(row.state)||!uuid(row.requestKey))
        return response('unavailable',404);
      const p=await stripe.accounts.retrieve(null);
      if(p?.id!==scope.platform||(p.livemode!==undefined&&p.livemode!==scope.livemode)||
        scope.livemode&&(p.charges_enabled!==true||p.payouts_enabled!==true))return response('unavailable',404);
      if(row.state==='reserved'){
        const start=Date.parse(row.reservedAt??''),age=now()-start;
        if(row.accountId!==null||!Number.isFinite(age)||age<0||age>=replayMs)return response('reconciliation_required',409);
        const created=await stripe.accounts.create(sellerAccountParams(actor),{
          idempotencyKey:'sk-open-seller-onboarding-'+(scope.livemode?'live':'test')+'-v1-'+actor+'-'+row.requestKey,
        });
        if(!exactAccount(created,created?.id,actor,scope.livemode))return response('reconciliation_required',409);
        if(await db.bind(actor,row.requestKey,created.id)!==true)return response('reconciliation_required',409);
        // Accept only the durable same-account binding after a CAS replay.
        row=await db.get(actor);
        if(row?.sellerId!==actor||row.state!=='bound'||row.accountId!==created.id)return response('reconciliation_required',409);
      }
      if(!account(row.accountId))return response('unavailable',404);
      const a=await stripe.accounts.retrieve(row.accountId);
      if(!exactAccount(a,row.accountId,actor,scope.livemode))return response('existing_connection_review',409);
      const ready=eligible(a);
      // A deliberate readback action can refresh short-lived capability
      // evidence, but it cannot open admission, move money or create accounts.
      if(op==='verify'&&await db.attest(actor,row.accountId,ready)!==true)return response('unavailable',409);
      if(ready)return response('stripe_ready');
      if(!creating)return response('requirements_pending');
      const link=await stripe.accountLinks.create({account:row.accountId,type:'account_onboarding',
        refresh_url:scope.origin+page+'?resume=1',return_url:scope.origin+page+'?returned=1'});
      const url=linkUrl(link?.url);
      return url?response('requirements_pending',200,{url}):response('unavailable',503);
    }catch{return response('unavailable',503);}
  };
}
