import type {SupabaseClient} from '@supabase/supabase-js';
import {paidOrderStatuses} from './orders';

export type SellerDashboardAccess='verified'|'legacy'|'buyer';

export async function sellerDashboardAccess(
  client:SupabaseClient,userId:string,retainLegacy=true,
):Promise<SellerDashboardAccess>{
  // Use the viewer's RLS-scoped client, never the service role. Do not fetch order
  // details or a customer's address just to decide whether the seller area opens.
  const role=await client.rpc('my_marketplace_profile').maybeSingle<{seller_verified:boolean}>();
  if(role.error)throw role.error;
  if(role.data?.seller_verified===true)return 'verified';
  if(!retainLegacy)return 'buyer';
  const [listings,orders]=await Promise.all([
    client.from('sneaker_listings').select('id',{head:true,count:'exact'}).eq('seller_id',userId).eq('is_official',false).limit(1),
    client.from('orders').select('id',{head:true,count:'exact'}).eq('seller_id',userId).eq('is_official',false).in('status',paidOrderStatuses).limit(1),
  ]);
  if((listings.count??0)>0||(orders.count??0)>0)return 'legacy';
  if(listings.error||orders.error)throw listings.error||orders.error;
  return 'buyer';
}
