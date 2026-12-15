import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {ordinarySignedHistoricalPickup} from '../src/lib/ordinary-buy-now-delivery-evidence.ts';

const key='synthetic_test_not_provider_key';
const tag='skord_'+'a'.repeat(32),trackingNumber='TEST1234',carrierCode=3011;
const now=Date.now(),paidAt=now-4*3600_000,registeredAt=now-3*3600_000,pickedUpAt=now-2*3600_000,deliveredAt=now-3600_000;
const iso=n=>new Date(n).toISOString();
const pickup={stage:'InTransit',sub_status:'InTransit_PickedUp',time_utc:iso(pickedUpAt)};
const delivered={stage:'Delivered',sub_status:'Delivered_Other',time_utc:iso(deliveredAt)};
const provider=(key,events)=>({provider:{key},events});
const fixture=(providers=[provider(carrierCode,[delivered,pickup])])=>({
  event:'TRACKING_UPDATED',data:{tag,number:trackingNumber,carrier:carrierCode,track_info:{
    latest_status:{status:'Delivered',sub_status:'Delivered_Other'},latest_event:delivered,tracking:{providers}}}});
const signed=(event,keyForSign=key)=>{
  const raw=Buffer.from(JSON.stringify(event));
  return {raw,sign:createHash('sha256').update(raw).update('/').update(keyForSign).digest('hex')};
};
const recovered=(providers,changes={},keyForSign=key)=>{
  const {raw,sign}=signed(fixture(providers),keyForSign);
  return ordinarySignedHistoricalPickup(raw,sign,key,{tag,trackingNumber,carrierCode,paidAt,registeredAt,...changes},now);
};

test('only a strict same-carrier pickup preceding signed delivery qualifies',()=>{
  assert.equal(recovered(),pickedUpAt);
  assert.equal(recovered([provider(carrierCode,[delivered,pickup,pickup])]),pickedUpAt);
  assert.equal(recovered([provider(carrierCode,[delivered]),provider(444,[pickup])]),null);
  assert.equal(recovered([provider(carrierCode,[delivered,pickup]),provider(carrierCode,[delivered,pickup])]),null);
  assert.equal(recovered([provider(carrierCode,[pickup])]),null);
  for(const t of [registeredAt-1,deliveredAt,now+60000]) {
    assert.equal(recovered([provider(carrierCode,[delivered,{...pickup,time_utc:iso(t)}])]),null);
  }
  assert.equal(recovered(undefined,{paidAt:registeredAt+1}),null);
  assert.equal(recovered(undefined,{tag:'skord_'+'b'.repeat(32)}),null);
  assert.equal(recovered(undefined,{},'invalid_signature'),null);
});

test('route recovers first delivery exactly once, respects scope and fails closed on races',async()=>{
  const source=new URL('../src/',import.meta.url);
  const stub=s=>'data:text/javascript,'+encodeURIComponent(s);
  const hook=registerHooks({resolve(spec,ctx,next){
    if(spec==='@/lib/server')return {url:stub('export class RequestError extends Error{}; export function admin(){return globalThis.__ordinaryCarrierTest.client}'),shortCircuit:true};
    if(spec==='@/lib/ordinary-buy-now-runtime')return {url:stub('export const ordinaryCarrierSettings=()=>({livemode:globalThis.__ordinaryCarrierTest.live,origin:"https://soldkicks.com",verifyOnly:false}); export async function assertOrdinaryWebhookVerificationIsPreLaunch(){throw Error("unexpected verify")}'),shortCircuit:true};
    if(spec==='@/lib/marketplace-preview-carrier')return {url:stub('export async function readLimitedCarrierBody(r,n){const b=new Uint8Array(await r.arrayBuffer()); return b.length<=n?b:null;}'),shortCircuit:true};
    if(spec.startsWith('@/'))return next(new URL(spec.slice(2)+'.ts',source).href,ctx);
    return next(spec,ctx);
  }});
  const old=process.env.ORDINARY_BUY_NOW_17TRACK_KEY;
  process.env.ORDINARY_BUY_NOW_17TRACK_KEY=key;
  let order, admitted, race, writes, rpcs;
  function reset(changes={}) {
    order={id:'synthetic-order',state:'paid',livemode:true,paid_at:iso(paidAt),registered_at:iso(registeredAt),
      tracking_number:trackingNumber,tracking_tag:tag,carrier_code:carrierCode,charge_id:'ch_local',intent_id:'pi_local',
      pickup_at:null,hold_reason:null,...changes};
    admitted=true;race=false;writes=0;rpcs=[];
  }
  globalThis.__ordinaryCarrierTest={live:true,client:{
    from(table){
      assert.equal(table,'ordinary_buy_now_orders');
      let patch=null;
      const predicates=[];
      const builder={
        select(){return builder;}, eq(k,v){predicates.push(()=>order[k]===v);return builder;},
        is(k,v){return builder.eq(k,v);}, update(p){patch=p;return builder;},
        async maybeSingle(){
          if(race&&patch){Object.assign(order,race===true?{hold_reason:'refund'}:race);}
          if(!predicates.every(f=>f()))return {error:null,data:null};
          if(patch){writes++;Object.assign(order,patch);}
          return {error:null,data:{...order}};
        },
        then(resolve,reject){return builder.maybeSingle().then(resolve,reject);},
      };
      return builder;
    },
    async rpc(name,args) {
      rpcs.push(name);
      assert.equal(args.p_order,order.id);
      if(name==='ordinary_buy_now_live_beta_attested')return {data:admitted,error:null};
      assert.equal(name,'ordinary_buy_now_live_beta_delivery');
      assert.equal(order.pickup_at,iso(pickedUpAt));
      assert.equal(args.p_delivery,iso(deliveredAt));
      assert.match(args.p_reference,/^[a-f0-9]{64}$/);
      return {data:true,error:null};
    }
  }};
  try{
    const {POST}=await import('../src/app/api/ordinary-buy-now/carrier/route.ts');
    const run=async (event=fixture(),signKey=key)=>{
      const {raw,sign}=signed(event,signKey);
      return (await POST(new Request('https://soldkicks.com/api/ordinary-buy-now/carrier',{method:'POST',body:raw,headers:{sign}}))).status;
    };
    reset();
    assert.equal(await run(),200);
    assert.deepEqual(rpcs,['ordinary_buy_now_live_beta_attested','ordinary_buy_now_live_beta_delivery']);
    assert.equal(await run(),200);
    assert.equal(writes,1);
    assert.equal(rpcs.at(-1),'ordinary_buy_now_live_beta_delivery'); // idempotent existing DB RPC
    for(const changed of [{hold_reason:'refund'},{state:'refunded'},{livemode:false}]){
      reset(changed);
      assert.equal(await run(),200);
      assert.equal(writes,0);assert.deepEqual(rpcs,[]);
    }
    reset();admitted=false;
    assert.equal(await run(),200);assert.equal(writes,0);assert.deepEqual(rpcs,['ordinary_buy_now_live_beta_attested']);
    reset();race=true;
    assert.equal(await run(),503);assert.equal(writes,0);assert.deepEqual(rpcs,['ordinary_buy_now_live_beta_attested']);
    reset();
    assert.equal(await run(fixture([provider(carrierCode,[delivered]),provider(444,[pickup])])),200);
    assert.equal(await run(fixture(),'invalid_signature'),400);
    assert.equal(writes,0);assert.deepEqual(rpcs,[]);
    const direct=fixture();direct.data.track_info.latest_status={status:'InTransit',sub_status:'InTransit_PickedUp'};
    direct.data.track_info.latest_event=pickup;
    const exception=fixture();exception.data.track_info.latest_status={status:'Exception'};
    for(const callback of [direct,exception]){
      reset({hold_reason:'refund'});
      assert.equal(await run(callback),200);assert.equal(writes,0);
      for(const drift of [{hold_reason:'refund'},{state:'refunded'},{carrier_code:444},{charge_id:'ch_other'},{livemode:false}]){
        reset();race=drift;
        assert.equal(await run(callback),200);assert.equal(writes,0);
      }
      reset();
      assert.equal(await run(callback),200);assert.equal(writes,1);
    }
    reset({livemode:false});
    globalThis.__ordinaryCarrierTest.live=false;
    assert.equal(await run(),200);assert.equal(writes,0);assert.deepEqual(rpcs,[]);
  }finally{
    hook.deregister();
    delete globalThis.__ordinaryCarrierTest;
    if(old===undefined)delete process.env.ORDINARY_BUY_NOW_17TRACK_KEY;
    else process.env.ORDINARY_BUY_NOW_17TRACK_KEY=old;
  }
});
