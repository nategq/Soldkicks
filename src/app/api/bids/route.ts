import {z} from 'zod';
import {account,admin,endpoint,RequestError} from '@/lib/server';

export const POST=endpoint(async request=>{
  const buyer=await account();
  const {listingId}=z.object({listingId:z.uuid()}).parse(await request.json());
  const {data,error}=await admin().rpc('place_bid',{p_listing:listingId,p_user:buyer.id});
  if (error?.code==='P0001') throw new RequestError(error.message,409);
  if (error) throw error;
  return data;
});
