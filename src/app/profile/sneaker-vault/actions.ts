'use server';

import {revalidatePath} from 'next/cache';
import {redirect} from 'next/navigation';
import {z} from 'zod';
import {db,viewer} from '@/lib/server';

import {vaultEnvironmentEnabled} from '@/lib/purchased-sneaker-vault';

const vaultPath='/profile/sneaker-vault';

function refresh(result:boolean){
  revalidatePath(vaultPath);
  if(result){
    revalidatePath('/[handle]','page');
    revalidatePath('/sellers/[id]','page');
  }
  redirect(vaultPath+(result?'?saved=1':'?saved=0'));
}

export async function setVaultVisibility(publish:boolean){
  if(!vaultEnvironmentEnabled())redirect('/profile');
  if(!await viewer())redirect('/login');
  if(typeof publish!=='boolean')return refresh(false);
  const {data,error}=await (await db()).rpc('set_purchased_sneaker_vault_visibility',{p_public:publish});
  return refresh(!error&&data===true);
}

export async function setVaultPair(orderId:string,show:boolean){
  if(!vaultEnvironmentEnabled())redirect('/profile');
  if(!await viewer())redirect('/login');
  if(!z.uuid().safeParse(orderId).success||typeof show!=='boolean')return refresh(false);
  const {data,error}=await (await db()).rpc('set_purchased_sneaker_vault_pair',{p_order:orderId,p_show:show});
  return refresh(!error&&data===true);
}
