import 'server-only';
import {admin} from './server';
import type {BuyableVariant} from './buyer-listing-variants';

/** Checkout options are explicitly curated by the database; never select private inventory directly. */
export async function listingVariantStock(listingId:string,allowPendingMigration=false):Promise<BuyableVariant[]>{
  const {data,error}=await admin().rpc('get_listing_variant_options',{p_listing:listingId});
  if(error){
    if(allowPendingMigration&&(error.code==='PGRST202'||error.code==='42883'))return [];
    throw error;
  }
  if(!Array.isArray(data))throw new Error('Size availability is unavailable.');
  return data;
}
