import {z} from 'zod';
import {account,admin,endpoint,RequestError,requireListingTradeAccess} from '@/lib/server';
import {maxBagQuantity} from '@/lib/shopping-bag';
import {POST as checkoutOne} from '@/app/api/checkout/route';

const cartRequest=z.object({items:z.array(z.object({
  listingId:z.uuid(),quantity:z.number().int().min(1).max(maxBagQuantity),
}).strict()).min(1).max(20)}).strict();

export const POST=endpoint(async request=>{
  // Do not allow a different site to start a reservation through the shopping bag.
  if(request.headers.get('origin')!==new URL(request.url).origin)
    throw new RequestError('Open the shopping bag on SoldKicks to check out.',403);
  const buyer=await account();
  const {items}=cartRequest.parse(await request.json());
  const ids=items.map(line=>line.listingId);
  if(new Set(ids).size!==ids.length)throw new RequestError('Combine duplicate pairs in your shopping bag.',400);
  const {data,error}=await admin().from('sneaker_listings')
    .select('id,seller_id,is_official,listing_type,status,moderated_at').in('id',ids);
  if(error)throw error;
  if(!data||data.length!==items.length||data.some(item=>
    item.listing_type!=='buy_now'||item.status!=='active'||item.moderated_at||item.seller_id===buyer.id))
    throw new RequestError('At least one pair is unavailable. Review your shopping bag.',409);
  const stores=new Set(data.map(item=>item.is_official?'official':'seller:'+item.seller_id));
  if(stores.size!==1)throw new RequestError('Check out separately for each store.',409);
  for(const listingId of ids)await requireListingTradeAccess(listingId,buyer.id);
  if(data.some(item=>!item.is_official))
    throw new RequestError('Independent seller checkout is not available yet. Your pairs are still saved.',409);
  if(items.length!==1||items[0].quantity!==1)
    throw new RequestError('Combined checkout is not available yet. Your pairs are saved; you can check out with one Official pair at a time.',409);
  // Keep the approved single-pair stock reservation and hosted payment path as the only live payment path.
  const response=await checkoutOne(new Request(new URL('/api/checkout',request.url),{
    method:'POST',headers:{'Content-Type':'application/json',Origin:request.headers.get('origin')!},body:JSON.stringify({
      listingId:items[0].listingId,fromCart:true,
    }),
  }));
  const payload=await response.json();
  if(!response.ok)throw new RequestError(payload.error??'Checkout could not start.',response.status);
  return payload;
});
