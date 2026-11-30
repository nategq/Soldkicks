'use server';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {db,viewer} from '@/lib/server';

export async function sendMessage(orderId:string,form:FormData) {
  const id=z.uuid().parse(orderId);
  const user=await viewer();
  if (!user) redirect('/login');
  const body=String(form.get('body')??'').trim();
  const {error}=await (await db()).from('order_messages').insert({order_id:id,author_id:user.id,body});
  if (error) redirect('/orders/'+id+'?error=save');
  revalidatePath('/orders/'+id);
}

export async function submitClaim(orderId:string,form:FormData) {
  const id=z.uuid().parse(orderId);
  const {error}=await (await db()).from('refund_cases').insert({
    order_id:id,reason:String(form.get('reason')),details:String(form.get('details')??'').trim(),
  });
  if (error && error.code!=='23505') redirect('/orders/'+id+'?error=save');
  revalidatePath('/orders/'+id);
}
