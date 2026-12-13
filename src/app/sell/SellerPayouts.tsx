import Link from 'next/link';
import type {SupabaseClient} from '@supabase/supabase-js';
import {dollars} from '@/lib/market';
import {orderStatusLabel,paidOrderStatuses} from '@/lib/orders';
import {sellerOrderBreakdown} from '@/lib/order-receipt-evidence';
import PayoutButton from './PayoutButton';

const base='/sell?view=payouts';
type Sale={id:string;sneaker_title:string;amount_cents:number;status:string};

export default async function SellerPayouts({client,sellerId,providerAccess,onboardingOpen,selected}:{
  client:SupabaseClient;sellerId:string;providerAccess:boolean;onboardingOpen:boolean;selected?:string|string[];
}){
  // Use the same viewer-scoped, non-Official order history as fulfillment. No
  // customer identity, shipment destination or provider identifiers are read.
  const {data,error}=await client.from('orders').select('id,sneaker_title,amount_cents,status')
    .eq('seller_id',sellerId).eq('is_official',false).in('status',paidOrderStatuses)
    .order('created_at',{ascending:false}).limit(25);
  const sales:Sale[]=error?[]:data??[];
  const sale=typeof selected==='string'?sales.find(row=>row.id===selected):undefined;
  // A URL parameter never reaches the private evidence reader without first
  // resolving to a row in the authenticated seller's visible order history.
  const breakdown=sale?await sellerOrderBreakdown(sellerId,sale.id):null;
  return <>
    <section className="panel space-y-3" aria-labelledby="provider-payout-heading">
      <h2 id="provider-payout-heading">Stripe payouts</h2>
      <p className="muted">Stripe is the source for pending and available balances, net proceeds, processing fees and bank payout dates. SoldKicks does not show a payout balance here.</p>
      {onboardingOpen?(providerAccess?<PayoutButton/>:<Link href="/profile?view=seller" className="underline">Complete seller payout setup</Link>):
        <p className="muted">Manage current payout details from your Stripe account.</p>}
    </section>
    <section id="sale-records" className="panel space-y-4" aria-labelledby="sale-records-heading">
      <h2 id="sale-records-heading">Recent order records</h2>
      <p className="muted text-sm">Up to 25 recorded independent orders from this dashboard, not a payout statement. Buy Now orders may appear separately in your Buy Now seller tools.</p>
      {error?<p role="alert">Order records are temporarily unavailable. <Link href={base} className="underline">Try again</Link>.</p>:
        !sales.length?<p className="muted">No paid order records are available in this workspace yet.</p>:<>
        {selected&&!sale&&<p role="status">That order is not in your recent order records.</p>}
        {sale&&<section id="recorded-sale" className="rounded-lg border border-zinc-700 p-3" aria-labelledby="recorded-sale-heading">
          <h3 id="recorded-sale-heading">Recorded sale: {sale.sneaker_title}</h3>
          {breakdown?<dl className="grid gap-2 sm:grid-cols-3">
            <div><dt>Original order total</dt><dd>{dollars(breakdown.grossCents)}</dd></div>
            <div><dt>Recorded marketplace fee</dt><dd>{dollars(breakdown.originalFeeCents)}</dd></div>
            <div><dt>Recorded buyer refund</dt><dd>{breakdown.recordedRefundCents===null?'Not confirmed':dollars(breakdown.recordedRefundCents)}</dd></div>
          </dl>:<p className="muted">Verified live fee and refund evidence is not available for this order.</p>}
          <Link href={'/orders/'+sale.id+'#sale-breakdown'} className="inline-flex min-h-11 items-center underline">Open order details</Link>
        </section>}
        <ul className="divide-y divide-zinc-800">{sales.map(row=><li key={row.id} className="break-words">
          <Link prefetch={false} href={base+'&order='+encodeURIComponent(row.id)+'#recorded-sale'}
            aria-current={sale?.id===row.id?'true':undefined}
            className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2 underline-offset-4 hover:underline">
            <span>{row.sneaker_title}</span><span>{dollars(row.amount_cents)} · {orderStatusLabel(row.status)}</span>
          </Link>
        </li>)}</ul>
      </>}
    </section>
  </>;
}
