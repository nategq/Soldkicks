import 'server-only';
import {admin} from '@/lib/server';
import {paidOrderStatuses} from '@/lib/orders';
import {buyerReceiptPath,hasLiveBuyerReceipt,recordedSellerBreakdown} from './order-receipt-link.mjs';

const baseColumns='id,status,payment_livemode,stripe_session_id,stripe_payment_intent_id,amount_cents';

// Caller obtains candidate IDs only from the buyer's existing RLS-filtered order
// history, and the private evidence lookup also explicitly filters to that buyer.
export async function buyerReceiptOrderIds(buyerId:string,candidates:string[]):Promise<Set<string>>{
  const ids=[...new Set(candidates.filter(id=>buyerReceiptPath(id)))];
  const confirmed=new Set<string>();
  if(!ids.length||process.env.VERCEL_ENV!=='production')return confirmed;
  try{
    const client=admin();
    for(let at=0;at<ids.length;at+=80){
      const {data,error}=await client.from('orders').select(baseColumns).eq('buyer_id',buyerId).in('id',ids.slice(at,at+80))
        .in('status',paidOrderStatuses);
      if(!error)for(const order of data??[])if(hasLiveBuyerReceipt(order))confirmed.add(order.id);
    }
  }catch{ /* Preserve order history if optional evidence cannot be loaded. */ }
  return confirmed;
}

// Only the authenticated seller of this one order can see these fields.
// The reporting view's null or zero refund value does not prove no refund took place.
export async function sellerOrderBreakdown(sellerId:string,orderId:string){
  if(!buyerReceiptPath(orderId)||process.env.VERCEL_ENV!=='production')return null;
  try{
    const client=admin();
    const {data,error}=await client.from('orders').select('id,status,payment_livemode,stripe_session_id,stripe_payment_intent_id,amount_cents,is_official,buyer_id,seller_id,fee_cents')
      .eq('id',orderId).eq('seller_id',sellerId).eq('is_official',false).in('status',paidOrderStatuses).maybeSingle();
    if(error||!data||data.seller_id!==sellerId||!hasLiveBuyerReceipt(data))return null;
    const report=await client.from('admin_directory_paid_orders').select('id,amount_cents,buyer_spend_cents')
      .eq('id',orderId).eq('seller_id',sellerId).eq('is_official',false).maybeSingle();
    return recordedSellerBreakdown(data,report.error?null:report.data);
  }catch{return null;}
}
