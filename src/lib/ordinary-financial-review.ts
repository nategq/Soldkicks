type ReviewReason='refund-review'|'dispute-review';

// Applied to the atomic UPDATE predicate. A later refund event must not
// replace a dispute or other hold; a dispute may supersede refund review.
export function ordinaryFinancialReviewUpdate(event:'charge.refunded'|'charge.dispute.created'){
  return event==='charge.dispute.created'
    ? {reason:'dispute-review',filter:'hold_reason.is.null,hold_reason.eq.refund-review'} as const
    : {reason:'refund-review',filter:'hold_reason.is.null'} as const;
}

export function ordinaryFinancialReviewAlreadyHeld(reason:ReviewReason,current:unknown){
  return typeof current==='string'&&current.length>0&&
    !(reason==='dispute-review'&&current==='refund-review');
}
