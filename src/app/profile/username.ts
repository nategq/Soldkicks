'use server';
import {db} from '@/lib/server';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';

export async function saveUsername(form:FormData) {
  const {error}=await (await db()).rpc('change_my_username',{p_name:String(form.get('username')??'').trim()});
  if(error) {
    const reason=(error.code==='23505'||/taken|already exists|duplicate/i.test(error.message))?'taken':(error.code==='22023'||/invalid|3.24/i.test(error.message))?'invalid':'failed';
    redirect('/profile?username='+reason);
  }
  revalidatePath('/members');
  revalidatePath('/members/[username]','page');
  revalidatePath('/profile');
  redirect('/profile?username=saved');
}