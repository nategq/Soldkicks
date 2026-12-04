import {z} from 'zod';
import {account,admin,endpoint,RequestError} from '@/lib/server';
import {maxStorefrontBidSeconds,minStorefrontBidSeconds} from '@/lib/storefront-bid-window';

export const POST=endpoint(async request=>{
  const seller=await account();
  if(!seller.seller_verified)throw new RequestError('Complete seller verification first.',403);
  const {id,durationSeconds}=z.object({
    id:z.uuid(),
    durationSeconds:z.number().int().min(minStorefrontBidSeconds).max(maxStorefrontBidSeconds),
  }).strict().parse(await request.json());
  const {data,error}=await admin().rpc('relist_storefront_bid',{
    p_seller:seller.id,p_listing:id,p_starts_at:null,p_duration_seconds:durationSeconds,
  });
  if(error?.code==='P0001'||error?.code==='23505')
    throw new RequestError(error.code==='23505'?'This listing is already relisted.':error.message,409);
  if(error)throw error;
  if(typeof data!=='string')throw new Error('Could not relist storefront bid');
  return {id:data};
});
