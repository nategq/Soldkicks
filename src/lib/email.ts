import 'server-only';
import {admin} from '@/lib/server';

export async function notifyOrder(id: string, kind: 'purchase' | 'shipping') {
  if (process.env.VERCEL_ENV !== 'production') return;
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!key || !from) { console.error('Order email configuration missing'); return; }
  try {
    const client = admin();
    const {data: order, error} = await client.from('orders')
      .select('id,buyer_email,buyer_id,seller_id,sneaker_title,amount_cents,status,shipping_carrier,tracking_number,stripe_session_id')
      .eq('id', id).single();
    if (error || !order) throw new Error('Order lookup failed');
    if (!['paid','awaiting_shipment','shipped','delivered'].includes(order.status)) return;
    if (kind === 'shipping' && !['shipped','delivered'].includes(order.status)) return;
    const test = !order.stripe_session_id?.startsWith('cs_live_');
    const prefix = test ? '[TEST] ' : '';
    const item = order.sneaker_title || 'Sneakers';
    const link = 'https://soldkicks.com/orders/' + id;
    const send = async (to: string | undefined | null, audience: string, subject: string, body: string) => {
      if (!to) return;
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Idempotency-Key': 'soldkicks/' + id + '/' + kind + '/' + audience},
        body: JSON.stringify({from, to: [to], subject: prefix + subject, text: prefix + body + '\n\nView your order: ' + link + '\nSupport: support@soldkicks.com'}),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) console.error('Order email rejected', kind, audience, response.status);
    };
    const buyer = order.buyer_email || (await client.auth.admin.getUserById(order.buyer_id)).data.user?.email;
    if (kind === 'purchase') {
      const seller = (await client.auth.admin.getUserById(order.seller_id)).data.user?.email;
      await Promise.allSettled([
        send(buyer, 'buyer', 'Your SoldKicks order is confirmed', 'Payment confirmed for ' + item + '. Total: $' + (order.amount_cents / 100).toFixed(2) + '.'),
        send(seller, 'seller', 'Your sneaker sold on SoldKicks', item + ' sold. Sign in to review shipping details and fulfill the order.'),
      ]).then(results => { if (results.some(r => r.status === 'rejected')) console.error('Order email transport failed'); });
    } else {
      await send(buyer, 'buyer', 'Your SoldKicks order has shipped', item + ' has shipped. Carrier: ' + order.shipping_carrier + '. Tracking: ' + order.tracking_number + '.');
    }
  } catch { console.error('Order notification failed', kind); }
}
