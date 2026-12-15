import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {ordinaryTrackingSubmission,sellerTrackingEnabled} from '../src/lib/ordinary-shipment-submission.ts';

const tracking={orderId:'10821e4b-fcaa-47b0-b159-6d07fbfcce57',carrier:'UPS',trackingNumber:' 1z487abc '};
test('accepts normalized tracking data but no seller, payment, pickup or verification override',()=>{
  assert.equal(ordinaryTrackingSubmission.parse(tracking).trackingNumber,'1Z487ABC');
  for(const patch of [{carrier:'unsupported'},{trackingNumber:'https://example.com'},
    {trackingNumber:'1Z'+ '9'.repeat(90)},{pickup_at:'2026-12-12'},{seller_id:tracking.orderId},
    {paid_at:'2026-12-12'},{registered_at:'2026-12-12'}]){
    assert.equal(ordinaryTrackingSubmission.safeParse({...tracking,...patch}).success,false);
  }
});
test('requires explicit seller tracking gate',()=>{
  assert.equal(sellerTrackingEnabled({}),false);
  assert.equal(sellerTrackingEnabled({ORDINARY_BUY_NOW_SELLER_TRACKING:'0'}),false);
  assert.equal(sellerTrackingEnabled({ORDINARY_BUY_NOW_SELLER_TRACKING:'1'}),true);
});
test('seller route only records an unverified submission against a paid own order',()=>{
  const route=readFileSync(new URL('../src/app/api/ordinary-buy-now/submit-tracking/route.ts',import.meta.url),'utf8');
  for(const boundary of [".eq('seller_id',seller.id)",".eq('livemode',config.livemode)",".eq('state','paid')",
    ".is('hold_reason',null)",".is('registered_at',null)",".is('seller_tracking_submitted_at',null)"]){
    assert.ok(route.includes(boundary),boundary);
  }
  assert.doesNotMatch(route,/\b(?:pickup_at|registered_at|tracking_tag)\s*:/);
  assert.doesNotMatch(route,/\b(?:fetch|Stripe)\s*\(/);
});

test('live carrier registration requires an exact label, paid pin, and attestation before writing',async()=>{
  const [{createRequire},{default:vm},{default:ts},{ordinaryBetaShipTo,ordinaryOregonPilotShipTo,sameOrdinaryShipTo}]=await Promise.all([
    import('node:module'),import('node:vm'),import('typescript'),import('../src/lib/ordinary-beta-shipping.ts'),
  ]);
  const require=createRequire(import.meta.url);
  const route=readFileSync(new URL('../src/app/api/ordinary-buy-now/register-shipment/route.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(route,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const shipTo={name:'Fixture Buyer',address:{line1:'123 Fixture Way',city:'Portland',state:'OR',country:'US',postal_code:'97201'}};
  const disallowed={...shipTo,address:{...shipTo.address,state:'WA'}};
  const other={...shipTo,address:{...shipTo.address,line1:'456 Fixture Way'}};
  let attestation=false,shipping=shipTo,writes=0;
  const builder=()=>({
    select(){return this},eq(){return this},is(){return this},not(){return this},
    async maybeSingle(){return {data:this.writing?{tracking_tag:'skord_'+'a'.repeat(48)}:{beta_ship_to:shipTo,shipping}}},
    update(){writes++;this.writing=true;return this},
  });
  class RequestError extends Error {}
  const mocks={
    '@/lib/server':{admin:()=>({from:builder,rpc:async()=>({data:attestation})}),RequestError},
    '@/lib/ordinary-buy-now-runtime':{ordinaryConfig:()=>({livemode:true})},
    '@/lib/marketplace-preview-carrier':{readLimitedCarrierBody:async r=>Buffer.from(await r.text())},
    '@/lib/ordinary-beta-shipping':{ordinaryBetaShipTo,ordinaryOregonPilotShipTo,sameOrdinaryShipTo},
    '@/lib/ordinary-shipment-submission':{},
  };
  const key='fixture-only-'+'a'.repeat(40);
  const exports={};
  vm.runInNewContext(compiled,{exports,require:(x)=>mocks[x]??require(x),URL,Response,process:{env:{ORDINARY_BUY_NOW_SHIPMENT_REGISTRAR_TOKEN:key}}});
  const request=(labelShipTo,token=key)=>new Request('https://soldkicks.com/api/ordinary-buy-now/register-shipment',{
    method:'POST',headers:{authorization:'Bearer '+token},
    body:JSON.stringify({orderId:tracking.orderId,trackingNumber:'1Z487ABC',carrierCode:21051,labelShipTo}),
  });
  assert.equal((await exports.POST(request(shipTo,'wrong'))).status,401);
  assert.equal((await exports.POST(request(undefined))).status,400);
  assert.equal((await exports.POST(request(disallowed))).status,400);
  assert.equal((await exports.POST(request(shipTo))).status,409);
  attestation=true;
  assert.equal((await exports.POST(request(other))).status,409);
  shipping=other;
  assert.equal((await exports.POST(request(shipTo))).status,409);
  assert.equal(writes,0);
  shipping=shipTo;
  assert.equal((await exports.POST(request(shipTo))).status,200);
  assert.equal(writes,1);
});
