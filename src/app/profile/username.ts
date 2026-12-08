'use server';
import {db,requireMarketplaceAccess,RequestError,viewer} from '@/lib/server';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {validDisplayName} from '@/lib/display-name';

export async function saveUsername(form:FormData) {
  const user=await viewer();
  if(!user)redirect('/login');
  try{await requireMarketplaceAccess(user.id);}
  catch(error){if(error instanceof RequestError)redirect('/profile?view=notices');throw error;}
  const displayName=String(form.get('username')??'').trim();
  if(!validDisplayName(displayName))redirect('/profile?username=invalid');
  const {error}=await (await db()).rpc('change_my_username',{p_name:displayName});
  if(error) {
    const reason=(error.code==='23505'||/taken|already exists|duplicate/i.test(error.message))?'taken':(error.code==='22023'||/invalid|3.24/i.test(error.message))?'invalid':'failed';
    redirect('/profile?username='+reason);
  }
  revalidatePath('/members');
  revalidatePath('/members/[username]','page');
  revalidatePath('/profile');
  redirect('/profile?username=saved');
}