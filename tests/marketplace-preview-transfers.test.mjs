import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const loader = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './seller-fees' && context.parentURL?.endsWith('/marketplace-preview-allocation.ts')) {
      return next(specifier + '.ts', context);
    }
    if (specifier === './marketplace-preview-allocation' && context.parentURL?.endsWith('/marketplace-preview-transfer-protocol.ts')) {
      return next(specifier + '.ts', context);
    }
    return next(specifier, context);
  },
});
const { previewTransferGroup, quotePreviewAllocation, validatePreviewAllocation } = await import('../src/lib/marketplace-preview-allocation.ts');
const { assertPreviewDestinations, assertPreviewPayment, executePreviewTransferLegs,
  previewAllocationDigest, previewStripeConfig } = await import('../src/lib/marketplace-preview-transfer-protocol.ts');
loader.deregister();

const orderId = 'ab1028aa-1234-4321-abcd-0123456789ab';
const chargeId = 'ch_fixtureCharge';
const group = previewTransferGroup(orderId);
const platform = 'acct_TestPlatform';
const supplier = 'acct_TestSupplier';
const host = 'acct_TestHost';
const hosted = (price = 1500, cost = 900) => quotePreviewAllocation({
  kind: 'supplier_hosted', grossCents: price, wholesaleCents: cost, supplierDestination: supplier, hostDestination: host,
});

test('allocates single sellers and hosted suppliers in integer cents without loss', () => {
  assert.deepEqual(hosted().transfers.map(x => x.amountCents), [900, 421]);
  assert.equal(hosted().feeCents, 105);
  assert.deepEqual(hosted(1500, 1321).transfers.map(x => x.amountCents), [1321, 0]);
  assert.throws(() => hosted(1500, 1322), /cover the supplier cost/);
  assert.throws(() => hosted(1500.5), /gross/);
  assert.throws(() => quotePreviewAllocation({kind:'supplier_hosted', grossCents:800, wholesaleCents:450,
    supplierDestination:supplier, hostDestination:supplier}), /different accounts/);
  for (const [kind, role, dest] of [['regular','seller','sellerDestination'], ['supplier_direct','supplier','supplierDestination']]) {
    assert.deepEqual(quotePreviewAllocation({kind,grossCents:1050,[dest]:supplier}),
      {kind,grossCents:1050,feeCents:74,transfers:[{role,destination:supplier,amountCents:916}],pricingVersion:'seller-fees-v3',estimatedProcessingCents:60});
  }
  assert.throws(() => validatePreviewAllocation({...hosted(),feeCents:0}), /inconsistent/);
  assert.equal(previewAllocationDigest(hosted()), previewAllocationDigest({...hosted(),anotherField:42}));
  assert.notEqual(previewAllocationDigest(hosted()), previewAllocationDigest(hosted(1500, 899)));
});

test('old snapshots preserve the exact Stripe allocation digest and are not repriced', () => {
  const old = {kind:'supplier_hosted',grossCents:1500,feeCents:105,
    transfers:[{role:'supplier',destination:supplier,amountCents:900},{role:'host',destination:host,amountCents:495}]};
  assert.deepEqual(validatePreviewAllocation(old),old);
  assert.equal(previewAllocationDigest(old),'78bc9207bf570cfa82b65451516446f59c99b5ca669e06ddd97e27e65041aa31');
  const v2 = {kind:'supplier_hosted',grossCents:1500,feeCents:89,
    transfers:[{role:'supplier',destination:supplier,amountCents:900},{role:'host',destination:host,amountCents:437}],
    pricingVersion:'seller-fees-v2',estimatedProcessingCents:74};
  assert.deepEqual(validatePreviewAllocation(v2),v2);
  assert.equal(previewAllocationDigest(v2),'556f034f3a38c653e0aa4b668a0038d486f8692373047a4434d9486d9ba1bbaa');
  assert.notEqual(previewAllocationDigest(v2),previewAllocationDigest(hosted()));
  assert.throws(() => validatePreviewAllocation({...hosted(),estimatedProcessingCents:60}), /inconsistent/);
});

test('disabled, production, live key, or unapproved sandbox destinations fail closed', async () => {
  const valid = {
    VERCEL_ENV:'preview', MARKETPLACE_PREVIEW_TRANSFERS:'enabled',
    MARKETPLACE_PREVIEW_STRIPE_KEY:['rk','test','fixtureOnly'].join('_'),
    MARKETPLACE_PREVIEW_STRIPE_PLATFORM:platform, MARKETPLACE_PREVIEW_STRIPE_DESTINATIONS:supplier+','+host,
  };
  assert.deepEqual(previewStripeConfig(valid).destinations,[supplier,host]);
  assert.throws(() => previewStripeConfig({ ...valid, VERCEL_ENV:'production' }), /disabled/);
  assert.throws(() => previewStripeConfig({ ...valid, MARKETPLACE_PREVIEW_STRIPE_KEY:['rk','live','fixtureOnly'].join('_') }), /incomplete/);
  assert.throws(() => previewStripeConfig({ ...valid, MARKETPLACE_PREVIEW_STRIPE_DESTINATIONS:platform }), /incomplete/);
  const state = {livemode:false, status:'active'};
  const stripe = {v2:{ core:{ accounts: {retrieve: async id => ({
    id, livemode: state.livemode, configuration:{recipient:{capabilities:{stripe_balance:{stripe_transfers:{status:state.status}}}}},
  })}}}};
  await assert.rejects(assertPreviewDestinations(stripe, platform, [supplier], hosted()), /not approved/);
  await assertPreviewDestinations(stripe, platform, [supplier, host], hosted());
  state.livemode = true;
  await assert.rejects(assertPreviewDestinations(stripe, platform, [supplier, host], hosted()), /not active/);
  state.livemode = false;
  state.status = 'restricted';
  await assert.rejects(assertPreviewDestinations(stripe, platform, [supplier, host], hosted()), /not active/);
});

test('only a succeeded, undisturbed platform sandbox charge bound to the exact allocation qualifies', async () => {
  const charge = {id:chargeId, payment_intent:'pi_Fixture', livemode:false, status:'succeeded', captured:true,
    paid:true, refunded:false, disputed:false, amount_refunded:0, currency:'usd', amount:1500, amount_captured:1500, transfer_group:group};
  const intent = {id:'pi_Fixture', livemode:false, status:'succeeded', latest_charge:chargeId,
    transfer_group:group, currency:'usd', amount:1500, amount_received:1500, metadata:{
      marketplace_preview_order_id:orderId, marketplace_preview_split:'v1', marketplace_preview_allocation:previewAllocationDigest(hosted()),
    }};
  const mock = (c=charge,i=intent,p=platform) => ({accounts:{retrieve:async()=>({id:p})},
    charges:{retrieve:async()=>c},paymentIntents:{retrieve:async()=>i}});
  const verified = s => assertPreviewPayment(s, platform, orderId, chargeId, hosted());
  await verified(mock());
  await assert.rejects(verified(mock(charge,intent,host)), /Wrong sandbox/);
  for(const overrides of [{livemode:true},{amount_refunded:1},{disputed:true},{status:'pending'},
    {transfer_data:{destination:host}},{transfer_group:'incorrect'},{amount:1499}]) {
    await assert.rejects(verified(mock({...charge,...overrides})), /ineligible|not an eligible/);
  }
  await assert.rejects(verified(mock(charge,{...intent,metadata:{...intent.metadata,marketplace_preview_allocation:'forged'}})), /pinned/);
});

function fixture(allocation = hosted()) {
  const attempts = new Map(), receipts = new Map(), calls = [], issued = new Map();
  let guardError = false, persistenceError = false;
  const now = Date.parse('2026-12-04T20:00:00Z');
  const store = {
    async getReceipt(role) { return receipts.get(role) ?? null; },
    async registerAttempt(role) {
      if (!attempts.has(role)) attempts.set(role, new Date(now).toISOString());
      return attempts.get(role);
    },
    async recordReceipt(role, id) {
      if (persistenceError) { persistenceError = false; throw new Error('Database connection lost after transfer'); }
      receipts.set(role,id);
    },
  };
  const stripe = {transfers:{async create(input, options) {
    calls.push({input,options});
    if (!issued.has(options.idempotencyKey)) issued.set(options.idempotencyKey, 'tr_Fixture' + (1 + issued.size));
    return {...input, id:issued.get(options.idempotencyKey), livemode:false};
  }}};
  const args = {stripe,store,orderId,chargeId,allocation,now:()=>now,
    assertReady:async()=>{if (guardError) throw new Error('No delivery evidence');}};
  return {attempts, receipts, calls, issued, args,
    block:()=>{guardError=true;}, loseReceipt:()=>{persistenceError=true;}};
}

test('no transfer before evidence, uses source and group, replays atomically per leg', async () => {
  const blocked = fixture();
  blocked.block();
  await assert.rejects(executePreviewTransferLegs(blocked.args), /delivery evidence/);
  assert.equal(blocked.calls.length,0);
  const fx = fixture();
  fx.loseReceipt();
  await assert.rejects(executePreviewTransferLegs(fx.args), /connection lost/);
  const completed = await executePreviewTransferLegs(fx.args);
  assert.deepEqual(completed.transfers, [{role:'supplier',transferId:'tr_Fixture1'},{role:'host',transferId:'tr_Fixture2'}]);
  assert.equal(fx.calls.length,3);
  assert.equal(fx.issued.size,2);
  assert.deepEqual(fx.calls[0],fx.calls[1]);
  assert.deepEqual(fx.calls[2],{input:{amount:421,currency:'usd',destination:host,source_transaction:chargeId,
    transfer_group:group,metadata:{marketplace_preview_order_id:orderId,marketplace_preview_role:'host'}},
    options:{idempotencyKey:group+'_host'}});
  assert.deepEqual(await executePreviewTransferLegs(fx.args), completed);
  assert.equal(fx.calls.length,3);
});

test('expired unknown attempt needs reconciliation, and break-even sends no zero transfer', async () => {
  const stale = fixture();
  stale.attempts.set('supplier','2026-12-03T20:00:00Z');
  await assert.rejects(executePreviewTransferLegs(stale.args), /reconciliation/);
  assert.equal(stale.calls.length,0);
  const zero = fixture(hosted(1500,1321));
  await executePreviewTransferLegs(zero.args);
  assert.equal(zero.calls.length,1);
});
