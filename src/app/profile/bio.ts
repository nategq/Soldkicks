'use server';
import {db,viewer} from '@/lib/server';
import {redirect} from 'next/navigation';

export async function saveBio(form:FormData){
  const user=await viewer();
  if(!user) redirect('/login');
  const bio=String(form.get('bio')??'').trim();
  if(bio.length>500) redirect('/profile?bio=invalid');
  const {data,error}=await (await db()).from('marketplace_profiles')
    .update({bio:bio||null}).eq('id',user.id).select('id').maybeSingle();
  redirect('/profile?bio='+(!error&&data?'saved':'failed'));
}
