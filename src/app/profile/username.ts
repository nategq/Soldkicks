'use server';
import {db,viewer} from '@/lib/server';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';

export async function saveUsername(form:FormData) {
  const user=await viewer();
  if(!user)redirect('/login');
  const client=await db();
  const onboarding=user.user_metadata?.username_required===true;
  const {error}=await client.rpc('change_my_username',{p_name:String(form.get('username')??'').trim()});
  if(error) {
    const reason=(error.code==='23505'||/taken|already exists|duplicate/i.test(error.message))?'taken':(error.code==='22023'||/invalid|3.24/i.test(error.message))?'invalid':'failed';
    redirect('/profile?username='+reason);
  }
  if(onboarding){const {error:metadataError}=await client.auth.updateUser({data:{username_required:false}});if(metadataError)redirect('/profile?username=failed');}
  revalidatePath('/members');
  revalidatePath('/members/[username]','page');
  revalidatePath('/profile');
  redirect('/profile?username=saved');
}