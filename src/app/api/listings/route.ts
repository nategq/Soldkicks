import {z} from 'zod';
import {account,admin,endpoint,RequestError} from '@/lib/server';
import {listingPhotoCount} from '@/lib/listing-photos';
import {brands,boxes,conditions} from '@/lib/market';

const input=z.object({
  brand:z.enum(brands),model_name:z.string().trim().min(1).max(100),
  style_code_sku:z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$/),
  us_size:z.number().min(.5).max(30).multipleOf(.1),condition:z.enum(conditions),box_status:z.enum(boxes),
  photos:z.array(z.string().min(1).max(200)).min(listingPhotoCount.min).max(listingPhotoCount.max),
  listing_type:z.enum(['buy_now','timed_auction','live_auction']),
  price_cents:z.number().int().min(500).max(1000000),
  buy_now_cents:z.number().int().min(500).max(1000000).optional(),
  days:z.union([z.literal(1),z.literal(3),z.literal(7)]).optional(),
});
export const POST=endpoint(async request=>{
  const user=await account();
  if (!user.seller_verified) throw new RequestError('Complete seller verification in your profile',403);
  const {photos,days,...listing}=input.parse(await request.json());
  if (new Set(photos).size!==photos.length || photos.some(p=>!p.startsWith(user.id+'/') || !/^[\w-]+\/[\w-]+\.(jpg|png|webp)$/.test(p))) {
    throw new RequestError('Upload distinct photos from your account');
  }
  if (listing.listing_type==='timed_auction' && !days) throw new RequestError('Choose an auction duration');
  const client=admin();
  const bucket=client.storage.from('sneaker-photos');
  for (const path of photos) {
    const {data,error}=await bucket.exists(path);
    if (error || !data) throw new RequestError('A sneaker photo could not be verified');
  }
  const {data,error}=await client.from('sneaker_listings').insert({...listing,seller_id:user.id,
    photo_urls:photos.map(path=>bucket.getPublicUrl(path).data.publicUrl),
    status:listing.listing_type==='live_auction'?'queued':'active',
    ends_at:listing.listing_type==='timed_auction'?new Date(Date.now()+days!*86400000).toISOString():null,
  }).select('id').single();
  if (error) throw error;
  return data;
});
