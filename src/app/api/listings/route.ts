import {approvedMultiSellerCanHost} from '@/lib/soldkicks-multi-seller-auction-live-browser-runtime';
import {readLiveAuctionBrowserScope} from '../../../lib/soldkicks-live-direct-auction-browser-scope.mjs';
import {listingVariantsPreview} from '@/lib/listing-variant-rollout';
import {z} from 'zod';
import {account,admin,db,endpoint,RequestError,viewer} from '@/lib/server';
import {listingDetails} from '@/lib/listing-input';
import {listingCreationInput,projectListingCreation,validateListingCreation} from '@/lib/listing-creation';

const listingCreationError=(message:string,status?:number)=>new RequestError(message,status);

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
  const payload=listingCreationInput.parse(incoming);
  if(ordinary&&(payload.listing_type!=='buy_now'||payload.dropship||payload.variants||payload.buy_now_cents!==undefined||
    payload.publish_at||payload.days!==undefined||payload.duration_seconds!==undefined)){
    throw new RequestError('Ordinary selling supports one in-hand Buy Now pair per listing.',403);
  }
  delete payload.ordinary;
  if((pilotQueueOnly||independentQueueOnly)&&(payload.listing_type!=='live_auction'||payload.dropship||payload.variants||
    payload.publish_at||payload.days!==undefined||payload.duration_seconds!==undefined||payload.buy_now_cents!==undefined))
    throw new RequestError('This seller can only queue an in-hand live auction sneaker.',403);
  delete payload.pilot_inventory;
  const checked=validateListingCreation(payload,user.id,listingVariantsPreview,listingCreationError);
  const {photos,publish_at,authenticity_attested,scan_memory,dropship,variants,listing,variantCategory}=checked;
  const client=admin();
  const bucket=client.storage.from('sneaker-photos');
  const {values,bidWindow}=await projectListingCreation(checked,user.id,bucket,listingCreationError);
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
