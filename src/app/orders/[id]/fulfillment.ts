'use server';

import {notifyOrder} from '@/lib/email';
import {redirect} from 'next/navigation';
import {z} from 'zod';
import {db, viewer} from '@/lib/server';
import {shippingCarriers} from '@/lib/orders';

const shipment = z.object({
  carrier: z.enum(shippingCarriers),
  tracking: z.string().trim().max(48).transform(number => number.replace(/\s/g, '').toUpperCase()),
});

export async function markAsShipped(orderId: string, form: FormData) {
  const id = z.uuid().parse(orderId);
  if (!await viewer()) redirect('/login');
  const input = shipment.safeParse({carrier: form.get('carrier'), tracking: form.get('tracking')});
  if (!input.success) redirect('/sell?shipping=invalid#orders-shipping');

  const {data, error} = await (await db()).rpc('ship_order', {
    p_order: id, p_carrier: input.data.carrier, p_tracking: input.data.tracking,
  });
  if (data && !error) await notifyOrder(id, 'shipping');
  const result = error?.code === '22023' ? 'invalid' : data && !error ? 'saved' : 'unavailable';
  redirect('/sell?shipping=' + result + '#orders-shipping');
}

export async function confirmDelivery(orderId: string) {
  const id = z.uuid().parse(orderId);
  if (!await viewer()) redirect('/login');
  const {data, error} = await (await db()).rpc('confirm_order_delivery', {p_order: id});
  redirect('/profile?delivery=' + (data && !error ? 'saved' : 'unavailable') + '#purchases');
}
