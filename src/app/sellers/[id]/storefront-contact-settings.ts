'use server';

import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {admin,viewer} from '@/lib/server';
import {storefrontHref} from '@/lib/storefront';
import {storefrontMailActive,storefrontContactAddress,type StorefrontContact} from '@/lib/storefront-contact';

const input=z.strictObject({
  action:z.enum(['hide','remove','publish']),
  source:z.enum(['registered','business','soldkicks']).optional(),
  address:z.string().max(254).optional(),
  consent:z.literal(true).optional(),
});
const table='soldkicks_storefront_contacts';

export async function saveStorefrontContact(request:unknown) {
  const actor=await viewer();
  if(!actor)return {error:'Sign in to edit your storefront contact.'};
  const parsed=input.safeParse(request);
  if(!parsed.success)return {error:'Check your contact settings.'};
  const {action,source,address,consent}=parsed.data;
  const db=admin();
  const {data:profile,error:profileError}=await db.from('marketplace_profiles')
    .select('id,username,seller_verified').eq('id',actor.id).maybeSingle();
  if(profileError||!profile||profile.id!==actor.id)return {error:'Storefront contact settings are unavailable.'};
  if(action==='publish'){
    if(!profile.seller_verified||!actor.email_confirmed_at||consent!==true||!source||!storefrontContactAddress(address)){
      return {error:'Verify your account and confirm the exact address you want to show publicly.'};
    }
    if(source==='soldkicks'&&!storefrontMailActive(process.env))return {error:'SoldKicks Mail is currently unavailable.'};
  }
  const saved=await db.rpc('soldkicks_set_storefront_contact',{
    p_owner:actor.id,p_action:action,p_source:source??null,p_address:address??null,p_public_consent:consent===true,
  });
  if(saved.error||saved.data!==true)return {error:'The contact could not be saved. Check the address and your verification status.'};
  revalidatePath('/sellers/'+actor.id);
  revalidatePath(storefrontHref(profile.username));
  if(action==='remove')return {error:null,contact:null};
  if(action==='hide'){
    const {data,error}=await db.from(table).select('source,address,visible').eq('seller_id',actor.id).maybeSingle<StorefrontContact>();
    if(error)return {error:'The address was hidden. Reload these settings to see the change.'};
    return {error:null,contact:data??null};
  }
  return {error:null,contact:{source:source!,address:address!,visible:true} satisfies StorefrontContact};
}
