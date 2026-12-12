import {z} from 'zod';
import {listingVariantsInput,validateListingVariants} from '@/lib/listing-variant-input';
import {listingPhotoCount} from '@/lib/listing-photos';
import {colors,sizeRanges} from '@/lib/market';
import {listingDetails} from '@/lib/listing-input';
import {dropshipInput} from '@/lib/dropship-input';
import {maxStorefrontBidSeconds,minStorefrontBidSeconds,storefrontBidWindow} from '@/lib/storefront-bid-window';

export const listingCreationInput=listingDetails.extend({
  is_official:z.never().optional(),
  ordinary:z.literal(true).optional(),
  pilot_inventory:z.literal(true).optional(),
  variants:listingVariantsInput.optional(),
  dropship:dropshipInput.optional(),
  price_cents:listingDetails.shape.price_cents.optional(),
  model_name:z.string().trim().max(100).optional(),
  style_code_sku:z.string().trim().regex(/^(?:[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63})?$/).default(''),
  size_system:listingDetails.shape.size_system.default('US'),
  us_size:z.number().multipleOf(.5),
  main_color:z.enum(colors),
  condition:listingDetails.shape.condition.refine(value=>value!=='Not specified'),
  authenticity_attested:z.literal(true),
  box_status:listingDetails.shape.box_status.default('Not specified'),
  scan_memory:z.object({embedding:z.array(z.number().finite()).length(512).optional(),colorway:z.string().trim().max(150).optional(),retailPrice:z.number().positive().max(10000).optional()}).optional(),
  photos:z.array(z.string().min(1).max(200)).min(listingPhotoCount.min).max(listingPhotoCount.max),
  listing_type:listingDetails.shape.listing_type.default('buy_now'),
  buy_now_cents:z.number().int().min(500).max(1000000).optional(),
  days:z.union([z.literal(1),z.literal(3),z.literal(7)]).optional(),
  duration_seconds:z.number().int().min(minStorefrontBidSeconds).max(maxStorefrontBidSeconds).optional(),
  publish_at:z.iso.datetime().optional(),
});

type CreationPayload = z.output<typeof listingCreationInput>;
type Failure = (message: string, status?: number) => Error;
const plainError: Failure = message => new Error(message);

export type ListingCreationPhotoReader = Readonly<{
  exists: (path: string) => PromiseLike<{data: boolean|null; error: unknown}>;
  getPublicUrl: (path: string) => {data: {publicUrl: string}};
}>;

// Caller retains authorization and mode eligibility checks before invoking
// these side-effect-free business rules. No listing insert occurs here.
export function validateListingCreation(
  payload: CreationPayload, sellerId: string, variantsPreviewEnabled: () => boolean,
  fail: Failure = plainError,
) {
  const {photos,days,duration_seconds,publish_at,buy_now_cents,authenticity_attested,scan_memory,dropship,variants,...listing}=payload;
  if(!authenticity_attested) throw fail('Confirm the sneakers are authentic.');
  const {min,max}=sizeRanges[listing.size_system];
  if (listing.us_size<min || listing.us_size>max) throw fail(`Choose a ${listing.size_system} size from ${min} to ${max}`);
  if (new Set(photos).size!==photos.length || photos.some(p=>!p.startsWith(sellerId+'/') || !/^[\w-]+\/[\w-]+\.(jpg|png|webp)$/.test(p))) {
    throw fail('Upload distinct photos from your account');
  }
  if (listing.listing_type!=='timed_auction' && (days!==undefined||duration_seconds!==undefined||publish_at||buy_now_cents!==undefined))
    throw fail('Bid scheduling is only available for Open for Bids.');
  const duration=duration_seconds??(days?days*86400:undefined);
  if (listing.listing_type==='timed_auction' && duration===undefined) throw fail('Choose a bid duration.');
  if (listing.listing_type!=='live_auction' && listing.price_cents===undefined) throw fail('Enter a price');
  if(dropship&&listing.listing_type!=='buy_now') throw fail('Supplier fulfillment is available for fixed-price listings only.');
  const variantCategory=listing.footwear_sizing==='womens'?'women':'men';
  if(variants){
    if(!variantsPreviewEnabled())throw fail('Size inventory is available only in the SoldKicks Sandbox.',404);
    if(listing.listing_type!=='buy_now'||dropship||!listing.footwear_sizing)
      throw fail('Size inventory is available for in-hand fixed-price sneakers only.');
    const first=variants[0];
    if(first.us_size!==listing.us_size||first.size_system!==listing.size_system||
      first.footwear_sizing!==listing.footwear_sizing||first.price_cents!==listing.price_cents){
      throw fail('The first stock row must match the listing size and price.');
    }
    try{validateListingVariants(variants,{mustHaveStock:true,category:variantCategory,brand:listing.brand});}
    catch(error){throw fail((error as Error).message);}
  }
  return {photos,publish_at,authenticity_attested,scan_memory,dropship,variants,listing,duration,variantCategory};
}

// Deliberately verify Storage before computing the schedule, just as the
// original creation route did. The caller provides the exact bucket.
export async function projectListingCreation(
  checked: ReturnType<typeof validateListingCreation>, sellerId: string, bucket: ListingCreationPhotoReader,
  fail: Failure = plainError, nowMs?: number,
) {
  const {photos,publish_at,scan_memory,duration,listing}=checked;
  for (const path of photos) {
    const {data,error}=await bucket.exists(path);
    if (error || !data) throw fail('A sneaker photo could not be verified');
  }
  let bidWindow:ReturnType<typeof storefrontBidWindow>|null=null;
  if(listing.listing_type==='timed_auction'&&duration!==undefined){
    try{bidWindow=storefrontBidWindow(duration,publish_at,nowMs);}
    catch(error){throw fail((error as Error).message);}
  }
  const values={...listing,retail_price_cents:scan_memory?.retailPrice?Math.round(scan_memory.retailPrice*100):null,price_cents:listing.price_cents??500,
    buy_now_cents:null,model_name:listing.model_name||'Sneaker',seller_id:sellerId,
    photo_urls:photos.map(path=>bucket.getPublicUrl(path).data.publicUrl),
    status:listing.listing_type==='live_auction'?'queued':'active',
    ends_at:bidWindow?.endsAt??null,
    ...(bidWindow?{storefront_starts_at:bidWindow.startsAt,storefront_duration_seconds:duration,storefront_drop_notify_requested:Boolean(publish_at)}:{}),
  };
  return {values,bidWindow};
}
