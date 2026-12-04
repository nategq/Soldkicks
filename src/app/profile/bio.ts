'use server';
import {db,requireMarketplaceAccess,RequestError,viewer} from '@/lib/server';
import {revalidatePath} from 'next/cache';
import {redirect} from 'next/navigation';

export async function saveBio(form:FormData){
  const user=await viewer();
  if(!user) redirect('/login');
  try{await requireMarketplaceAccess(user.id);}
  catch(error){if(error instanceof RequestError)return {ok:false};throw error;}
  const bio=String(form.get('bio')??'').trim();
  if(bio.length>500) return {ok:false};
  const {data,error}=await (await db()).from('marketplace_profiles')
    .update({bio:bio||null}).eq('id',user.id).select('id').maybeSingle();
  if(error||!data) return {ok:false};
  revalidatePath('/profile');
  revalidatePath('/sellers/'+user.id);
  return {ok:true};
}
