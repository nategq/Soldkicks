'use client';

// Order-group partial-failure progress (integration continuation §4).
// Renders nothing unless the caller passes enabled=true, which a server
// component must derive from orderGroupCheckoutGate() -- test mode only,
// live/production hard-refused there. Copy comes from the pure view model
// in order-group-progress.mjs: the separate-payments disclosure is shown
// verbatim, processing is never presented as paid, and a failed child is
// labelled not-charged with a retry only while its reservation is valid.
import type {OrderGroup} from '@/lib/order-group.mjs';
import {orderGroupProgress,type OrderGroupProgressRow} from '@/lib/order-group-progress.mjs';

export default function OrderGroupProgress({group,now,enabled,onRetry}:{
  group:OrderGroup;
  now:number;
  enabled:boolean;
  onRetry?:(row:OrderGroupProgressRow)=>void;
}){
  if(!enabled) return null;
  const progress=orderGroupProgress(group,now);
  return <section aria-label="Order group payment progress" className="space-y-4">
    <div className="space-y-1">
      <h2 className="text-lg font-black">{progress.headline}</h2>
      <p className="text-sm text-blue-100">{progress.disclosure}</p>
      <p className="text-sm">
        Paid so far: <strong>{progress.paidLabel}</strong>
        {progress.remainingCents>0&&<> · Still to pay: <strong>{progress.remainingLabel}</strong></>}
        {' '}· Total: <strong>{progress.totalLabel}</strong>
      </p>
    </div>
    <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percentPaid}
      aria-label={`${progress.paidCount} of ${progress.paymentCount} payments complete`}
      className="h-2 overflow-hidden rounded-full border border-[#006BB6]">
      <div className="h-full bg-[#F58426]" style={{width:`${progress.percentPaid}%`}}/>
    </div>
    {progress.partialFailure&&<p role="status" className="rounded-lg border border-[#F58426] px-3 py-2 text-sm">
      Some seller orders are paid and will ship. Only the unpaid seller orders below still need attention —
      a failed payment was not charged.
    </p>}
    <ol className="space-y-3">
      {progress.rows.map(row=><li key={row.childKey}
        className="space-y-1 rounded-lg border border-[#006BB6] px-3 py-2">
        <p className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-bold">Seller order {row.index+1} of {progress.childCount}</span>
          <span>{row.totalLabel}</span>
        </p>
        <p className="text-sm"><strong>{row.label}.</strong> {row.detail}</p>
        {row.isNext&&row.payable&&<p className="text-sm text-[#ffac63]">Next payment to make.</p>}
        {row.retryable&&onRetry&&<button type="button" onClick={()=>onRetry(row)}
          className="button min-h-11 text-sm">Retry this payment</button>}
      </li>)}
    </ol>
  </section>;
}
