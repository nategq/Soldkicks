import {z} from 'zod';
import {endpoint} from '@/lib/server';
import {listingVariantStock} from '@/lib/listing-variant-stock';

export const GET=endpoint(async (request)=>{
  const listingId=z.uuid().parse(new URL(request.url).searchParams.get('listing'));
  return {options:await listingVariantStock(listingId)};
},true);
