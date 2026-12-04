'use server';

import {revalidatePath} from 'next/cache';
import {redirect} from 'next/navigation';
import {z} from 'zod';
import {requireAdministrator} from '@/lib/administrator';
import {admin} from '@/lib/server';

export async function changeTopSeller(form:FormData){
  await requireAdministrator();
  const back='/admin?tab=users&designation=';
  const parsed=z.object({id:z.uuid(),next:z.enum(['yes','no'])}).safeParse({
    id:form.get('seller_id'),
    next:form.get('designation'),
  });
  if(!parsed.success)redirect(back+'invalid#top-seller-settings');
  const enabled=parsed.data.next==='yes';
  const change=admin().from('marketplace_profiles').update({is_top_seller:enabled}).eq('id',parsed.data.id);
  const {data,error}=await (enabled?change.eq('seller_verified',true):change).select('id').maybeSingle();
  if(error||!data)redirect(back+'unavailable#top-seller-settings');
  revalidatePath('/');
  revalidatePath('/admin');
  redirect(back+'saved#top-seller-settings');
}
