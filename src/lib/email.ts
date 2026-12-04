import 'server-only';
import {admin} from '@/lib/server';
import {notifyMarketplace} from '@/lib/marketplace-notifications';
import {orderNoticeEligible} from '@/lib/marketplace-notification-policy';

export async function notifyOrder(id:string,kind:'purchase'|'shipping'){
  if(process.env.VERCEL_ENV!=='production'||process.env.STRIPE_MODE!=='live')return;
  try{
    const {data,error}=await admin().from('orders')
      .select('id,buyer_id,seller_id,amount_cents,status,shipping_carrier,stripe_session_id,payment_livemode')
      .eq('id',id).single();
    if(error||!data)throw new Error('Order notification lookup failed');
    if(!orderNoticeEligible(data,kind))return;
    const detail='/orders/'+data.id;
    const purchases='/profile?view=purchases#purchases';
    if(kind==='shipping'){
      await notifyMarketplace({
        userId:data.buyer_id,kind:'buyer-order-shipped',eventId:data.id,
        subject:'📦 Your SoldKicks order has shipped',title:'Your kicks are on the way',
        message:'Your order has shipped. Sign in to see the carrier, tracking number, and order details.',
        href:purchases,cta:'Track your order',
      });
      return;
    }
    const amount=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(data.amount_cents/100);
    await Promise.all([
      notifyMarketplace({
        userId:data.buyer_id,kind:'buyer-order-paid',eventId:data.id,
        subject:'✅ SoldKicks order confirmed and payment received',title:'Order confirmed. Payment received.',
        message:'We received your payment of '+amount+'. You can view the order and your payment receipt from your SoldKicks purchases.',
        href:purchases,cta:'View order and receipt',
      }),
      ...(data.seller_id===data.buyer_id?[]:[notifyMarketplace({
        userId:data.seller_id,kind:'seller-new-sale',eventId:data.id,
        subject:'🔥 You made a sale on SoldKicks',title:'A new order is paid',
        message:'Payment was confirmed for a SoldKicks sale. Sign in to review the order and next steps. Keep payment and order communication on SoldKicks.',
        href:detail,cta:'View your order',
      })]),
    ]);
  }catch{console.error('SoldKicks order notification could not be prepared',kind);}
}
