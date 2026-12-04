'use server';

import {notifyOrder} from '@/lib/email';
import {redirect} from 'next/navigation';
import {z} from 'zod';
import {admin,db,viewer} from '@/lib/server';
import {requireAdministrator} from '@/lib/administrator';
import {supplierOrderId} from '@/lib/dropship-input';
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


export async function fulfillViaSupplier(orderId:string,source:'seller'|'admin',form:FormData){
  const id=z.uuid().safeParse(orderId);
  const isAdmin=source==='admin';
  const actor=isAdmin?await requireAdministrator():await viewer();
  if(!actor)redirect('/login');
  const target=isAdmin?'/admin?tab=marketplace&shipping=':'/sell?view=orders&shipping=';
  const finish=(status:string)=>redirect(target+status+(isAdmin?'#transactions':'#orders-shipping'));
  const input=shipment.extend({supplier_order_id:supplierOrderId}).safeParse({
    carrier:form.get('carrier'),tracking:form.get('tracking'),supplier_order_id:form.get('supplier_order_id'),
  });
  if(!id.success||!input.success)return finish('invalid');
  const {data,error}=await admin().rpc('soldkicks_fulfill_dropship',{
    p_order:id.data,p_actor:actor.id,p_admin:isAdmin,p_supplier_order:input.data.supplier_order_id,
    p_carrier:input.data.carrier,p_tracking:input.data.tracking,
  });
  if(data===true&&!error)await notifyOrder(id.data,'shipping');
  return finish(error?.code==='22023'?'invalid':data===true&&!error?'saved':'unavailable');
}
