import {approvedMultiSellerCanHost} from '@/lib/soldkicks-multi-seller-auction-live-browser-runtime';
import {readLiveAuctionBrowserScope} from '../../../lib/soldkicks-live-direct-auction-browser-scope.mjs';
import {listingVariantsPreview} from '@/lib/listing-variant-rollout';
import {listingVariantsInput,validateListingVariants} from '@/lib/listing-variant-input';
import {z} from 'zod';
import {account,admin,db,endpoint,RequestError,viewer} from '@/lib/server';
import {listingPhotoCount} from '@/lib/listing-photos';
import {colors,sizeRanges} from '@/lib/market';
import {listingDetails} from '@/lib/listing-input';
import {dropshipInput} from '@/lib/dropship-input';
import {maxStorefrontBidSeconds,minStorefrontBidSeconds,storefrontBidWindow} from '@/lib/storefront-bid-window';

const input=listingDetails.extend({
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
export const POST=endpoint(async request=>{
  const user=await account();
  const incoming=await request.json();
  const delegates=incoming?.pilot_inventory===true;
  const ordinary=incoming?.ordinary===true;
  let pilotQueueOnly=false;
  const independentCandidate=!ordinary&&!user.seller_verified&&!delegates?await viewer():null;
  const independentQueueOnly=independentCandidate?.id===user.id&&await approvedMultiSellerCanHost(independentCandidate);
  if(ordinary){
    const {ordinaryActor,ordinaryCanList}=await import('@/lib/ordinary-buy-now-runtime');
    const actor=await ordinaryActor();
    if(delegates||actor.id!==user.id||!await ordinaryCanList(actor.id))
      throw new RequestError('Complete seller verification in your profile',403);
  }else if (!user.seller_verified&&!independentQueueOnly){
    const scope=readLiveAuctionBrowserScope();
    if(!scope||(delegates?scope.hostId:scope.merchantProfileId)!==user.id)
      throw new RequestError('Complete seller verification in your profile',403);
    const {approvedPilotCanQueue,approvedHostCanQueueForPilot}=await import('../../../lib/soldkicks-live-direct-auction-browser-runtime');
    const signed=await viewer();
    pilotQueueOnly=delegates?await approvedHostCanQueueForPilot(signed):await approvedPilotCanQueue(signed);
    if(!pilotQueueOnly)throw new RequestError('Complete seller verification in your profile',403);
  }
  if(delegates&&!pilotQueueOnly){
    if(readLiveAuctionBrowserScope()?.hostId!==user.id)throw new RequestError('Pilot inventory is unavailable',403);
    const {approvedHostCanQueueForPilot}=await import('../../../lib/soldkicks-live-direct-auction-browser-runtime');
    pilotQueueOnly=await approvedHostCanQueueForPilot(await viewer());
    if(!pilotQueueOnly)throw new RequestError('Pilot inventory is unavailable',403);
  }
  const payload=input.parse(incoming);
  if(ordinary&&(payload.listing_type!=='buy_now'||payload.dropship||payload.variants||payload.buy_now_cents!==undefined||
    payload.publish_at||payload.days!==undefined||payload.duration_seconds!==undefined)){
    throw new RequestError('Ordinary selling supports one in-hand Buy Now pair per listing.',403);
  }
  delete payload.ordinary;
  if((pilotQueueOnly||independentQueueOnly)&&(payload.listing_type!=='live_auction'||payload.dropship||payload.variants||
    payload.publish_at||payload.days!==undefined||payload.duration_seconds!==undefined||payload.buy_now_cents!==undefined))
    throw new RequestError('This seller can only queue an in-hand live auction sneaker.',403);
  delete payload.pilot_inventory;
  const {photos,days,duration_seconds,publish_at,buy_now_cents,authenticity_attested,scan_memory,dropship,variants,...listing}=payload;
  if(!authenticity_attested) throw new RequestError('Confirm the sneakers are authentic.');
  const {min,max}=sizeRanges[listing.size_system];
  if (listing.us_size<min || listing.us_size>max) throw new RequestError(`Choose a ${listing.size_system} size from ${min} to ${max}`);
  if (new Set(photos).size!==photos.length || photos.some(p=>!p.startsWith(user.id+'/') || !/^[\w-]+\/[\w-]+\.(jpg|png|webp)$/.test(p))) {
    throw new RequestError('Upload distinct photos from your account');
  }
  if (listing.listing_type!=='timed_auction' && (days!==undefined||duration_seconds!==undefined||publish_at||buy_now_cents!==undefined))
    throw new RequestError('Bid scheduling is only available for Open for Bids.');
  const duration=duration_seconds??(days?days*86400:undefined);
  if (listing.listing_type==='timed_auction' && duration===undefined) throw new RequestError('Choose a bid duration.');
  if (listing.listing_type!=='live_auction' && listing.price_cents===undefined) throw new RequestError('Enter a price');
  if(dropship&&listing.listing_type!=='buy_now') throw new RequestError('Supplier fulfillment is available for fixed-price listings only.');
  const variantCategory=listing.footwear_sizing==='womens'?'women':'men';
  if(variants){
    if(!listingVariantsPreview())throw new RequestError('Size inventory is available only in the SoldKicks Sandbox.',404);
    if(listing.listing_type!=='buy_now'||dropship||!listing.footwear_sizing)
      throw new RequestError('Size inventory is available for in-hand fixed-price sneakers only.');
    const first=variants[0];
    if(first.us_size!==listing.us_size||first.size_system!==listing.size_system||
      first.footwear_sizing!==listing.footwear_sizing||first.price_cents!==listing.price_cents){
      throw new RequestError('The first stock row must match the listing size and price.');
    }
    try{validateListingVariants(variants,{mustHaveStock:true,category:variantCategory,brand:listing.brand});}
    catch(error){throw new RequestError((error as Error).message);}
  }
  const client=admin();
  const bucket=client.storage.from('sneaker-photos');
  for (const path of photos) {
    const {data,error}=await bucket.exists(path);
    if (error || !data) throw new RequestError('A sneaker photo could not be verified');
  }
  let bidWindow:ReturnType<typeof storefrontBidWindow>|null=null;
  if(listing.listing_type==='timed_auction'&&duration!==undefined){
    try{bidWindow=storefrontBidWindow(duration,publish_at);}
    catch(error){throw new RequestError((error as Error).message);}
  }
  const values={...listing,retail_price_cents:scan_memory?.retailPrice?Math.round(scan_memory.retailPrice*100):null,price_cents:listing.price_cents??500,
    buy_now_cents:null,model_name:listing.model_name||'Sneaker',seller_id:user.id,
    photo_urls:photos.map(path=>bucket.getPublicUrl(path).data.publicUrl),
    status:listing.listing_type==='live_auction'?'queued':'active',
    ends_at:bidWindow?.endsAt??null,
    ...(bidWindow?{storefront_starts_at:bidWindow.startsAt,storefront_duration_seconds:duration,storefront_drop_notify_requested:Boolean(publish_at)}:{}),
  };
  let data:{id:string};
  if(delegates){
    const {queueHostInventoryForPilot}=await import('../../../lib/soldkicks-live-direct-auction-browser-runtime');
    const id=await queueHostInventoryForPilot(await viewer(),{
      brand:listing.brand,model_name:values.model_name,style_code_sku:listing.style_code_sku,
      size_system:listing.size_system,us_size:listing.us_size,main_color:listing.main_color,
      condition:listing.condition,box_status:listing.box_status,description:listing.description??null,
      footwear_sizing:listing.footwear_sizing??null,footwear_category:variantCategory,
      price_cents:values.price_cents,retail_price_cents:null,photos,authenticity_attested,
    });
    if(!id)throw new RequestError('The merchant queue could not be verified',409);
    data={id};
  }else if(variants){
    const result=await client.rpc('create_seller_inventory_variants',{
      p_seller:user.id,p_item:{...values,footwear_category:variantCategory},p_variants:variants,
    });
    if(result.error?.code==='P0001')throw new RequestError(result.error.message,409);
    if(result.error||typeof result.data!=='string')throw new Error('Size inventory was not saved');
    data={id:result.data};
  }else if(dropship){
    const result=await client.rpc('soldkicks_create_dropship_listing',{p_seller:user.id,p_item:values,p_supplier:dropship});
    if(result.error||typeof result.data!=='string')throw result.error??new Error('Supplier listing was not saved');
    data={id:result.data};
  }else{
    const result=await client.from('sneaker_listings').insert({...values,...(ordinary?{ordinary_buy_now:true}:{})}).select('id').single();
    if(result.error||!result.data)throw result.error??new Error('Listing was not saved');
    data=result.data;
  }
  if(!ordinary&&!pilotQueueOnly&&scan_memory&&listing.style_code_sku&&listing.model_name){
    const {error:memoryError}=await client.from('sneaker_catalog').insert({
      brand:listing.brand,model:listing.model_name,style_code:listing.style_code_sku.toUpperCase(),
      colorway:scan_memory.colorway||listing.main_color,review_status:'pending',retail_price_cents:scan_memory.retailPrice?Math.round(scan_memory.retailPrice*100):null,
      ...(scan_memory.embedding?.some(n=>n!==0)?{image_embedding:JSON.stringify(scan_memory.embedding),embedding_model:'openai/clip-vit-base-patch32'}:{})
    });
    if(memoryError)console.warn('SmartScan catalog contribution failed',memoryError.code);
  }
  return {...data,scheduled:Boolean(publish_at&&bidWindow)};
});

const listingId=z.object({id:z.uuid()});
const change=listingDetails.extend({...listingId.shape,is_official:z.never().optional(),ordinary:z.literal(true).optional()});

function mutationResult(data:{id:string}|null,error:{code:string;message:string}|null){
  if(error?.code==='P0001') throw new RequestError(error.message,409);
  if(error?.code==='23514'&&error.message.includes('soldkicks_dropship_listing_shape'))throw new RequestError('A dropship listing must remain fixed-price.');
  if(error?.code==='23514') throw new RequestError('Choose US 4–16 or EU 36–51 in half sizes.');
  if(error) throw error;
  if(!data) throw new RequestError('Listing not found',404);
  return data;
}

export const PATCH=endpoint(async request=>{
  const {id,ordinary,...details}=change.parse(await request.json());
  const client=await db();
  const user=await viewer();
  if(!user) throw new RequestError('Log in to continue',401);
  if(ordinary){
    const {ordinaryActor,ordinarySettings}=await import('@/lib/ordinary-buy-now-runtime');
    if(!ordinarySettings()||details.listing_type!=='buy_now')throw new RequestError('This listing cannot be edited here.',403);
    const actor=await ordinaryActor();
    const {data,error}=await admin().from('sneaker_listings').update(details)
      .eq('id',id).eq('seller_id',actor.id).eq('ordinary_buy_now',true).eq('status','active').select('id').maybeSingle();
    return mutationResult(data,error);
  }
  // Do not allow an auction-only seller to gain a new listing lane via edits.
  if(details.listing_type!==undefined&&details.listing_type!=='live_auction'){
    const seller=await account();
    if(!seller.seller_verified)throw new RequestError('Complete seller verification to change the listing type.',403);
  }
  const {data,error}=await client.from('sneaker_listings').update(details)
    .eq('id',id).eq('seller_id',user.id).select('id').maybeSingle();
  return mutationResult(data,error);
});

export const DELETE=endpoint(async request=>{
  const {id,ordinary}=listingId.extend({ordinary:z.literal(true).optional()}).parse(await request.json());
  if(ordinary){
    const {ordinaryActor,ordinarySettings}=await import('@/lib/ordinary-buy-now-runtime');
    if(!ordinarySettings())throw new RequestError('This listing cannot be removed here.',403);
    const actor=await ordinaryActor();
    const {data,error}=await admin().from('sneaker_listings').delete()
      .eq('id',id).eq('seller_id',actor.id).eq('ordinary_buy_now',true).eq('status','active').select('id').maybeSingle();
    return mutationResult(data,error);
  }
  const client=await db();
  const user=await viewer();
  if(!user) throw new RequestError('Log in to continue',401);
  const {data,error}=await client.from('sneaker_listings').delete()
    .eq('id',id).eq('seller_id',user.id).select('id').maybeSingle();
  return mutationResult(data,error);
});

const stockChange=z.object({id:z.uuid(),available_units:z.number().int().min(0).max(10000)}).strict();
export const PUT=endpoint(async request=>{
  if(!listingVariantsPreview())throw new RequestError('Not found',404);
  const {id,available_units}=stockChange.parse(await request.json());
  const user=await account();
  if(!user.seller_verified)throw new RequestError('Complete seller verification in your profile',403);
  const {data,error}=await admin().rpc('adjust_seller_inventory_variant',{p_seller:user.id,p_listing:id,p_units:available_units});
  if(error?.code==='P0001')throw new RequestError('This size is not available for stock edits.',409);
  if(error||typeof data!=='number')throw new Error('Size inventory was not updated.');
  return {id,available_units:data};
});
