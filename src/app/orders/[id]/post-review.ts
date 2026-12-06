'use server';
import {db,requireMarketplaceAccess,RequestError,viewer} from '@/lib/server';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {parseBuyerReviewForm} from '@/lib/verified-buyer-review';

export async function postReview(orderId:string, form:FormData) {
  const id=z.uuid().parse(orderId);
  const user=await viewer();
  if(!user)redirect('/login');
  try{await requireMarketplaceAccess(user.id);}
  catch(error){if(error instanceof RequestError)redirect('/profile?view=notices');throw error;}
  const input=parseBuyerReviewForm(form);
  if(!input)redirect('/orders/'+id+'?error=review-input#review-seller');
  const {error}=await (await db()).rpc('submit_delivered_buyer_review',{
    p_order:id,p_rating:input.rating,p_body:input.comment,p_tags:input.tags,
  });
  if(error) redirect('/orders/'+id+'?error=review#review-seller');
  revalidatePath('/orders/'+id);
  revalidatePath('/members/[username]','page');
  revalidatePath('/profile');
  revalidatePath('/marketplace');
  revalidatePath('/sellers/[id]','page');
  redirect('/orders/'+id+'#review-seller');
}
