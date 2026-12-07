import 'server-only';
import {admin} from '@/lib/server';
import {notifyMarketplace,type MarketplaceNoticeResult} from '@/lib/marketplace-notifications';
import {orderNoticeEligible} from '@/lib/marketplace-notification-policy';
import {buyerReceiptNoticeLink} from '@/lib/order-receipt-link.mjs';
import {productionOrderNotifications,shipmentNoticeText} from '@/lib/supplier-fulfillment-notice';

type OrderNoticeKind='purchase'|'shipping';
type Client=ReturnType<typeof admin>;
type RetryJob={order_id:string;kind:OrderNoticeKind;attempts:number;created_at:string};
const jobs='soldkicks_order_notice_retry';
const orderColumns='id,buyer_id,seller_id,amount_cents,status,stripe_session_id,stripe_payment_intent_id,payment_livemode,shipping_carrier,tracking_number';
const live=()=>productionOrderNotifications(process.env);

async function sendOrderNotice(client:Client,id:string,kind:OrderNoticeKind,jobCreatedAt:string):Promise<MarketplaceNoticeResult>{
  const {data,error}=await client.from('orders').select(orderColumns).eq('id',id).maybeSingle();
  if(error)throw new Error('Order notification lookup failed');
  if(!data||!orderNoticeEligible(data,kind))return 'skipped';
  const purchases='/profile?view=purchases#purchases';
  if(kind==='shipping'){
    return notifyMarketplace({
      userId:data.buyer_id,kind:'buyer-order-shipped',eventId:data.id,
      subject:'📦 Your SoldKicks order has shipped',title:'Your kicks are on the way',
      message:shipmentNoticeText(data.shipping_carrier,data.tracking_number),
      href:'/orders/'+data.id,cta:'Track your order',
    });
  }
  const amount=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(data.amount_cents/100);
  const results=await Promise.all([
    notifyMarketplace({
      userId:data.buyer_id,kind:'buyer-order-paid',eventId:data.id,
      subject:'✅ SoldKicks order confirmed and payment received',title:'Order confirmed. Payment received.',
      message:'We received your payment of '+amount+'. You can view the order and your payment receipt from your SoldKicks purchases.',
      href:purchases,cta:'View order and receipt',
      ...buyerReceiptNoticeLink(data,jobCreatedAt),
    }),
    ...(data.seller_id===data.buyer_id?[]:[notifyMarketplace({
      userId:data.seller_id,kind:'seller-new-sale',eventId:data.id,
      subject:'🔥 You made a sale on SoldKicks',title:'A new order is paid',
      message:'Payment was confirmed for a SoldKicks sale. Sign in to review the order and next steps. Keep payment and order communication on SoldKicks.',
      href:'/orders/'+data.id,cta:'View your order',
    })]),
  ]);
  return results.includes('retry')?'retry':results.includes('sent')?'sent':'skipped';
}

async function processOrderNotice(client:Client,job:RetryJob){
  let status:MarketplaceNoticeResult='retry';
  const now=Date.now();
  if(now-Date.parse(job.created_at)>=7*86_400_000){
    status='skipped';
    console.warn('SoldKicks order notification retry expired',job.kind);
  }else{
    try{status=await sendOrderNotice(client,job.order_id,job.kind,job.created_at);}
    catch{console.warn('SoldKicks order notification will retry',job.kind);}
  }
  const attempts=job.attempts+1;
  const patch=status==='retry'
    ?{attempts,next_attempt_at:new Date(now+60_000*Math.min(180,5*2**Math.min(6,job.attempts))).toISOString()}
    :{attempts,state:'complete',completed_at:new Date(now).toISOString()};
  // Concurrent attempts may safely share the delivery ledger and idempotency
  // key. Only the worker still holding this row version advances its retry.
  const {error}=await client.from(jobs).update(patch).eq('order_id',job.order_id).eq('kind',job.kind)
    .eq('state','pending').eq('attempts',job.attempts);
  if(error)throw new Error('Order notification retry state could not be saved');
  return status;
}

export async function notifyOrder(id:string,kind:OrderNoticeKind){
  if(!live())return;
  try{
    const client=admin();
    const {data,error}=await client.from('orders').select(orderColumns).eq('id',id).maybeSingle();
    if(error)throw new Error('Order notification lookup failed');
    if(!data||!orderNoticeEligible(data,kind))return;
    const insert=await client.from(jobs).upsert({order_id:id,kind},{onConflict:'order_id,kind',ignoreDuplicates:true});
    if(insert.error)throw new Error('Order notification could not be queued');
    const job=await client.from(jobs).select('order_id,kind,attempts,created_at').eq('order_id',id).eq('kind',kind)
      .eq('state','pending').lte('next_attempt_at',new Date().toISOString()).maybeSingle();
    if(job.error)throw new Error('Order notification queue lookup failed');
    if(job.data)await processOrderNotice(client,job.data as RetryJob);
  }catch{console.error('SoldKicks order notification could not be prepared',kind);}
}

export async function processOrderNoticeRetries():Promise<{processed:number;retrying:number}>{
  if(!live())return {processed:0,retrying:0};
  const client=admin();
  const {data,error}=await client.from(jobs).select('order_id,kind,attempts,created_at').eq('state','pending')
    .lte('next_attempt_at',new Date().toISOString()).order('next_attempt_at').limit(5);
  if(error)throw new Error('Could not load pending order notifications');
  const results=await Promise.allSettled((data as RetryJob[]).map(job=>processOrderNotice(client,job)));
  return {processed:results.length,retrying:results.filter(result=>result.status==='rejected'||result.value==='retry').length};
}
