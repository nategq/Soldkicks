'use server';
import {db,requireMarketplaceAccess,RequestError,viewer} from '@/lib/server';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {z} from 'zod';

export async function postReview(orderId:string, form:FormData) {
  const id=z.uuid().parse(orderId);
  const user=await viewer();
  if(!user)redirect('/login');
  try{await requireMarketplaceAccess(user.id);}
  catch(error){if(error instanceof RequestError)redirect('/profile?view=notices');throw error;}
  const {error}=await (await db()).rpc('submit_seller_review',{
    p_order:id,p_rating:Number(form.get('rating')),p_body:String(form.get('body')??'').trim(),
  });
  if(error && error.code!=='23505') redirect('/orders/'+id+'?error=review');
  revalidatePath('/orders/'+id);
  revalidatePath('/members/[username]','page');
}
