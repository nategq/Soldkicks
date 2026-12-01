import {z} from 'zod';
import {account,admin,endpoint,RequestError} from '@/lib/server';
import {listingPhotoCount} from '@/lib/listing-photos';
import {boxes,colors,conditions,sizeRanges,sizeSystems} from '@/lib/market';

const input=z.object({
  brand:z.string().trim().min(1).max(64).refine(value=>!Array.from(value).some(character=>character.charCodeAt(0)<32||(character.charCodeAt(0)>=127&&character.charCodeAt(0)<=159))),
  model_name:z.string().trim().max(100).optional(),
  style_code_sku:z.string().trim().regex(/^(?:[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63})?$/).default(''),
  size_system:z.enum(sizeSystems).default('US'),
  us_size:z.number().multipleOf(.5),
  main_color:z.enum(colors),
  condition:z.enum(conditions).default('Not specified'),
  box_status:z.enum(boxes).default('Not specified'),
  photos:z.array(z.string().min(1).max(200)).min(listingPhotoCount.min).max(listingPhotoCount.max),
  listing_type:z.enum(['buy_now','timed_auction','live_auction']).default('buy_now'),
  price_cents:z.number().int().min(500).max(1000000),
  buy_now_cents:z.number().int().min(500).max(1000000).optional(),
  days:z.union([z.literal(1),z.literal(3),z.literal(7)]).optional(),
});
export const POST=endpoint(async request=>{
  const user=await account();
  if (!user.seller_verified) throw new RequestError('Complete seller verification in your profile',403);
  const {photos,days,...listing}=input.parse(await request.json());
  const {min,max}=sizeRanges[listing.size_system];
  if (listing.us_size<min || listing.us_size>max) throw new RequestError(`Choose a ${listing.size_system} size from ${min} to ${max}`);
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
  const {data,error}=await client.from('sneaker_listings').insert({...listing,model_name:listing.model_name||'Sneaker',seller_id:user.id,
    photo_urls:photos.map(path=>bucket.getPublicUrl(path).data.publicUrl),
    status:listing.listing_type==='live_auction'?'queued':'active',
    ends_at:listing.listing_type==='timed_auction'?new Date(Date.now()+days!*86400000).toISOString():null,
  }).select('id').single();
  if (error) throw error;
  return data;
});
