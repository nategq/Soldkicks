import test from 'node:test';
import assert from 'node:assert/strict';
import {readLiveAuctionBrowserScope} from '../src/lib/soldkicks-live-direct-auction-browser-scope.mjs';
import {buildLiveAuctionBrowser} from '../src/lib/soldkicks-live-direct-auction-browser.mjs';

const origin='https://soldkicks.com';
const host='f15640dd-29a2-41d7-b095-53af68694072',merchant='9ed2292f-23c8-45e7-befd-1af15b9d43f6',seller='acct_1Uk6uMQ6vSdwFPCm';
const [roomId,roundId,buyerId,consentId,listingId]=[1,2,3,4,5].map(n=>`${n}0000000-0000-4000-8000-000000000000`);
const env={VERCEL_ENV:'production',STRIPE_MODE:'test',NEXT_PUBLIC_APP_URL:origin,
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',SOLDKICKS_DIRECT_AUCTION_BROWSER_MODE:'pilot',
  SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved',SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'live',
  SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'drain',SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE:merchant,SOLDKICKS_DIRECT_AUCTION_BROADCAST_HOST_PROFILE:host,
  SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT:seller,SOLDKICKS_DIRECT_AUCTION_BUYER_STRIPE_KEY:'rk_live_SYNTHETICONLYNOPROVIDER'};
const scope=readLiveAuctionBrowserScope(env);
assert.ok(scope);
const request=b=>new Request(origin+'/api/live/direct-auction',{method:'POST',headers:{origin,'content-type':'application/json'},
  body:JSON.stringify(b)});
function fixture({actor=buyerId,ready=true,emailVerified=true,room=roomId}={}){
  const calls=[];
  const entry=buildLiveAuctionBrowser({scope,viewVerifiedSession:async()=>({id:actor,emailVerified}),
    checkTradeAccess:async()=>true,assertLiveReady:async()=>ready,
    runHost:async(op,args)=>{calls.push(['host',op,args]);return{state:'live',roomId};},
    rpc:async(name,args)=>{
      calls.push([name,args]);
      if(name.endsWith('enroll_pilot_buyer')||name.endsWith('bind_buyer_setup'))return true;
      if(name.endsWith('read_actor_view'))return {roomId:room,roundId,state:'preparing',serverNow:'2026-12-08T12:00:00Z',
        canBid:true,cardReady:false,readyToBid:false,requiredCount:1};
      if(name.endsWith('reserve_buyer_setup'))return {roomId,roundId,consentId,buyerId,accountId:seller,
        state:'reserved',mayReplay:true,customerId:'cus_synthetic'};
      return null;
    },provider:{
      reserveCustomer:async a=>{calls.push(['customer',a]);return 'cus_synthetic';},
      createSetupSession:async(params,opts)=>{
        calls.push(['checkout',params,opts]);
        return {stripeAccount:seller,session:{id:'cs_live_synthetic',mode:'setup',livemode:true,customer:'cus_synthetic',
          metadata:params.metadata,status:'open',url:'https://checkout.stripe.com/c/setup/synthetic'}};
      },
      readSession:async()=>null,authorizeAndRelease:async()=>null,
    }});
  return {entry,calls};
}
test('requires exact canonical production, fully activated single pilot, and independent key',()=>{
  for(const drift of [{VERCEL_ENV:'preview'},{SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'verify'},
    {SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE:host},{SOLDKICKS_DIRECT_AUCTION_BROADCAST_HOST_PROFILE:merchant},{SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:''},
    {SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'verify'},{NEXT_PUBLIC_APP_URL:'https://www.soldkicks.com'},
    {STRIPE_SECRET_KEY:env.SOLDKICKS_DIRECT_AUCTION_BUYER_STRIPE_KEY}])
    assert.equal(readLiveAuctionBrowserScope({...env,...drift}),null);
});
test('actual Next live route and host-room endpoint remain closed without integrated activation flags',async()=>{
  const publicApi=await import('../src/app/api/live/direct-auction/route.ts');
  const hostApi=await import('../src/app/api/live/direct-auction/host-room/route.ts');
  const res=await publicApi.POST(request({action:'enroll',roomId}));
  assert.equal(res.status,404);
  assert.equal(res.headers.get('cache-control'),'private, no-store');
  assert.equal((await hostApi.POST(request({title:'Test'}))).status,404);
});
test('only confirmed session actor may join; host and missing attestation do not mutate',async()=>{
  for(const f of [fixture({actor:host}),fixture({actor:merchant}),fixture({ready:false}),fixture({emailVerified:false})]){
    assert.ok([401,404].includes((await f.entry(request({action:'enroll',roomId}))).status));assert.deepEqual(f.calls,[]);
  }
  const f=fixture();
  assert.deepEqual(await (await f.entry(request({action:'enroll',roomId}))).json(),{state:'enrolled'});
  assert.deepEqual(f.calls,[['soldkicks_auction_enroll_pilot_buyer',{p_room:roomId,p_actor:buyerId,p_host:host,p_account:seller}]]);
});
test('only the pinned host acts on room; browser cannot provide an account or invitation',async()=>{
  for(const denied of [fixture(),fixture({actor:merchant})]){
    assert.equal((await denied.entry(request({action:'open_broadcast',roomId}))).status,404);
    assert.deepEqual(denied.calls,[]);
  }
  const f=fixture({actor:host});
  assert.equal((await f.entry(request({action:'prepare',roomId,listingId,openingBidCents:1000,buyerId}))).status,400);
  assert.deepEqual(f.calls,[]);
  assert.equal((await f.entry(request({action:'open_broadcast',roomId}))).status,200);
  assert.deepEqual(f.calls,[['host','open_broadcast',{p_operation:'open_broadcast',p_room:roomId,p_actor:host,p_account:seller,
    p_round:null,p_listing:null,p_opening:null,p_buyer_a:null,p_buyer_b:null}]]);
});
test('live Checkout setup is buyer, seller, room/round and durable consent bound',async()=>{
  const req=request({action:'setup',roomId,roundId,consentVersion:'soldkicks-direct-auction-card-v1'});
  const f=fixture();
  assert.deepEqual(await (await f.entry(req)).json(),{state:'setup',url:'https://checkout.stripe.com/c/setup/synthetic'});
  const [,params,opts]=f.calls.find(a=>a[0]==='checkout');
  assert.equal(params.customer,'cus_synthetic');
  assert.equal(params.mode,'setup');
  assert.equal(params.success_url,origin+'/live/'+roomId+'?auctionCard=complete');
  assert.deepEqual(opts,{stripeAccount:seller,idempotencyKey:'sk-auction-buyer-setup-'+consentId});
  const stale=fixture({room:listingId});
  assert.equal((await stale.entry(request({action:'setup',roomId,roundId,consentVersion:'soldkicks-direct-auction-card-v1'}))).status,404);
  assert.equal(stale.calls.some(([n])=>['customer','checkout'].includes(n)),false);
});

test('production provider binds exact live $10 Intent before confirming, then only releases the same hold',async()=>{
  const {buildLiveAuctionBuyerStripeProvider}=await import('../src/lib/soldkicks-direct-auction-preview-provider.mjs');
  const held={roundId,buyerId,consentId,sellerAccount:seller,customerId:'cus_synthetic',paymentMethodId:'pm_synthetic',
    amountCents:1000,currency:'usd',replayUntil:new Date(Date.now()+60000).toISOString(),idempotencyKey:'sk-entry-v1-'+listingId};
  const events=[];let intent,allowBind=false;
  const transport={
    accounts:{retrieve:async id=>id?{id,type:'standard',country:'US',details_submitted:true,charges_enabled:true,payouts_enabled:true,
      capabilities:{card_payments:'active'},controller:{stripe_dashboard:{type:'full'},fees:{payer:'account'},losses:{payments:'stripe'}},
      requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]}}:{id:scope.platformAccountId}},
    customers:{retrieve:async id=>({id,livemode:true,metadata:{soldkicks_private_auction_live_buyer:buyerId}})},
    paymentMethods:{retrieve:async id=>({id,type:'card',livemode:true,customer:held.customerId})},
    paymentIntents:{
      async create(p,o){assert.equal(p.confirm,false);assert.equal(o.stripeAccount,seller);
        assert.equal(o.idempotencyKey,held.idempotencyKey+'-create');events.push('create');
        intent??={...p,id:'pi_synthetic',livemode:true,status:'requires_confirmation',amount_received:0,amount_capturable:0};
        return intent;},
      async retrieve(_id,p){return p.expand?{...intent,latest_charge:{object:'charge',id:'ch_synthetic',
        livemode:true,payment_intent:intent.id,amount:1000,currency:'usd',captured:false,amount_captured:0,status:'succeeded',
        payment_method_details:{type:'card'}}}:intent;},
      async confirm(_id,p,o){assert.equal(p.off_session,true);assert.equal(o.idempotencyKey,held.idempotencyKey+'-confirm');
        events.push('confirm');intent.status='requires_capture';intent.amount_capturable=1000;},
      async cancel(_id,p,o){assert.deepEqual(p,{});assert.equal(o.idempotencyKey,held.idempotencyKey+'-release');
        events.push('release');intent.status='canceled';intent.amount_capturable=0;},
    },
  };
  const provider=buildLiveAuctionBuyerStripeProvider({scope,stripe:transport,bindLiveHoldIntent:async p=>{
    assert.deepEqual(p,{p_round:roundId,p_buyer:buyerId,p_consent:consentId,p_attempt:listingId,p_seller_account:seller,
      p_customer:held.customerId,p_method:held.paymentMethodId,p_intent:'pi_synthetic'});
    events.push('bind');return allowBind;
  }});
  await assert.rejects(provider.authorizeAndRelease(held),/could not be bound/);
  assert.deepEqual(events,['create','bind']);allowBind=true;
  assert.deepEqual((await provider.authorizeAndRelease(held)).capturedCents,0);
  assert.equal((await provider.authorizeAndRelease(held)).status,'canceled');
  assert.deepEqual(events,['create','bind','create','bind','confirm','release','create','bind']);
});

test('actual Stream token entry authorizes only canonical broadcast delegate and preserves legacy ownership',async()=>{
  const {registerHooks}=await import('node:module');
  const db={actor:host,role:'pilot_host',owner:merchant,events:[]};
  globalThis.__soldkicksPilotStreamFixture=db;
  const data=code=>'data:text/javascript,'+encodeURIComponent(code);
  const fixtures={
    '@/lib/soldkicks-live-direct-auction-browser-runtime':data(`
      export async function readHostedLivePilotCameraRole(id,u){
        const f=globalThis.__soldkicksPilotStreamFixture;
        f.events.push(['role',id,u.id]);return f.role;
      }`),
    '@/lib/marketplace-moderation':data(`export async function assertMarketplaceCanBroadcast(){}`),
    '@/lib/server':data(`
      const f=globalThis.__soldkicksPilotStreamFixture;
      export const viewer=async()=>({id:f.actor,email_confirmed_at:'2026-12-08'});
      export class RequestError extends Error{constructor(m,s){super(m);this.status=s;}}
      export const endpoint=fn=>async request=>{try{return Response.json(await fn(request));}catch(e){return Response.json({error:e.message},{status:e.status??500});}};
      export const video=()=>({upsertUsers:async(u)=>f.events.push(['stream-user',u[0].id]),
        generateUserToken:()=> 'anonymous-mock',generateCallToken:opts=>(f.events.push(['sign',opts]),'signed-fixture')});
      export const admin=()=>({from(){let owner;return {select(){return this;},eq(k,x){if(k==='seller_id')owner=x;return this;},
        in(){return this;},is(){return this;},async maybeSingle(){return {data:owner===f.owner?{id:'legacy'}:null,error:null};}};}});
    `),
  };
  const hook=registerHooks({resolve(spec,context,next){return next(fixtures[spec]??spec,context);}});
  let POST;
  try{({POST}=await import('../src/app/api/stream-token/route.ts'));}finally{hook.deregister();}
  const req=()=>new Request(origin+'/api/stream-token',{method:'POST',
    headers:{origin,'content-type':'application/json'},body:JSON.stringify({spectator:false,roomId})});
  try{
    assert.equal((await POST(req())).status,200);
    assert.deepEqual(db.events.at(-1),['sign',{user_id:host,call_cids:['livestream:'+roomId],validity_in_seconds:900}]);
    db.actor=merchant;db.role='denied';db.events=[];
    assert.equal((await POST(req())).status,403);
    assert.equal(db.events.some(e=>e[0]==='sign'||e[0]==='stream-user'),false);
    db.role='legacy';db.events=[];
    assert.equal((await POST(req())).status,200);
    assert.equal(db.events.at(-1)[1].user_id,merchant);
    db.actor=buyerId;db.events=[];
    assert.equal((await POST(req())).status,403);
    assert.equal(db.events.some(e=>e[0]==='sign'),false);
  }finally{delete globalThis.__soldkicksPilotStreamFixture;}
});
