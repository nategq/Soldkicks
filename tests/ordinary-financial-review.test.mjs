import assert from 'node:assert/strict';
import test from 'node:test';
import {ordinaryFinancialReviewAlreadyHeld,ordinaryFinancialReviewUpdate} from '../src/lib/ordinary-financial-review.ts';

test('refund delivery never replaces an existing dispute or another review hold',()=>{
  const refund=ordinaryFinancialReviewUpdate('charge.refunded');
  assert.deepEqual(refund,{reason:'refund-review',filter:'hold_reason.is.null'});
  for(const existing of ['refund-review','dispute-review','carrier-exception']){
    assert.equal(ordinaryFinancialReviewAlreadyHeld(refund.reason,existing),true);
  }
  assert.equal(ordinaryFinancialReviewAlreadyHeld(refund.reason,null),false);
});

test('disputes can upgrade a prior refund but must retry when that upgrade did not stick',()=>{
  const dispute=ordinaryFinancialReviewUpdate('charge.dispute.created');
  assert.deepEqual(dispute,{reason:'dispute-review',filter:'hold_reason.is.null,hold_reason.eq.refund-review'});
  assert.equal(ordinaryFinancialReviewAlreadyHeld(dispute.reason,'refund-review'),false);
  assert.equal(ordinaryFinancialReviewAlreadyHeld(dispute.reason,'dispute-review'),true);
  assert.equal(ordinaryFinancialReviewAlreadyHeld(dispute.reason,'carrier-exception'),true);
  assert.equal(ordinaryFinancialReviewAlreadyHeld(dispute.reason,undefined),false);
});
