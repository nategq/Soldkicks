import {z} from 'zod';
import {admin,endpoint,RequestError} from '@/lib/server';
import {listingVariantBrowsingEnabled} from '@/lib/listing-variant-rollout';
import {buyableVariants} from '@/lib/buyer-listing-variants';

export const GET=endpoint(async request=>{
  if(!listingVariantBrowsingEnabled())throw new RequestError('Not found',404);
  const query=new URL(request.url).searchParams;
  const id=z.uuid().parse(query.get('listing'));
  const group=z.uuid().parse(query.get('group'));
  // The service-only function returns stock only for public, tradable, exactly matching
  // siblings; no raw official supplier inventory or unpublished quantity is queried here.
  const {data,error}=await admin().rpc('get_listing_variant_options',{p_listing:id});
  if(error)throw new RequestError('Size availability is temporarily unavailable.',503);
  return {options:buyableVariants(data,group)};
},true);
