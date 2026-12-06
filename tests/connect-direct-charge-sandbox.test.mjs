import assert from 'node:assert/strict';
import test from 'node:test';
import {sandboxConfig, stripeRequest, verifyDirectCharge, verifySeller} from '../scripts/connect-direct-charge-sandbox.mjs';

const env = {STRIPE_MODE:'test', SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_test_fixture', SOLDKICKS_CONNECT_SANDBOX_SELLER:'acct_Fixture'};
const config = sandboxConfig(env);
const account = {id:config.seller, country:'US', charges_enabled:true, controller:{fees:{payer:'account'}, losses:{payments:'stripe'}}};

test('fails closed on live key, live mode, missing key or production', () => {
  for (const change of [{SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_live_fixture'}, {STRIPE_MODE:'live'},
    {SOLDKICKS_CONNECT_SANDBOX_KEY:''}, {VERCEL_ENV:'production'}]) {
    assert.throws(() => sandboxConfig({...env,...change}));
  }
});
test('refuses accounts that pass loss liability or processing fees to the platform', () => {
  assert.doesNotThrow(() => verifySeller(account, config.seller));
  assert.throws(() => verifySeller({...account, controller:{...account.controller, losses:{payments:'application'}}},config.seller));
  assert.throws(() => verifySeller({...account, controller:{...account.controller, fees:{payer:'application'}}},config.seller));
});
test('connected-account request uses Stripe-Account; platform verification does not', async () => {
  const calls=[];
  const request=stripeRequest(config, async (url,options) => {
    calls.push({url,options});
    return new Response('{}');
  });
  await request('accounts/acct_Fixture',{scoped:false});
  await request('payment_intents',{method:'POST',form:{amount:'1000'}});
  assert.equal(calls[0].options.headers['Stripe-Account'],undefined);
  assert.equal(calls[1].options.headers['Stripe-Account'],config.seller);
  assert.equal(calls[1].options.redirect,'error');
});
test('decline, 7% direct fee and seller-scoped full refund match the sandbox contract', async () => {
  const calls=[];
  const replies=[account,{declined:true},{id:'pi_Fixture',livemode:false,status:'succeeded',
    amount_received:1000,application_fee_amount:70,transfer_data:null},{status:'succeeded',amount:1000}];
  await verifyDirectCharge(config, async (path,opts) => { calls.push({path,...opts}); return replies.shift(); },'fixture');
  assert.equal(calls[1].form.payment_method,'pm_card_chargeDeclined');
  assert.equal(calls[2].form.application_fee_amount,'70');
  assert.equal('transfer_data' in calls[2].form,false);
  assert.equal(calls[3].form.refund_application_fee,'true');
  assert.equal('reverse_transfer' in calls[3].form,false);
});
test('ineligible accounts halt before any Stripe write', async () => {
  const calls=[];
  await assert.rejects(verifyDirectCharge(config, async (path,opts) => {
    calls.push({path,...opts}); return {...account, charges_enabled:false};
  }), /not US charge-enabled/);
  assert.equal(calls.length,1);
  assert.notEqual(calls[0].method,'POST');
});
