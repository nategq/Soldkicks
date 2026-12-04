import 'server-only';
import {requireAdministrator} from './administrator';
import {admin} from './server';

export type DirectoryRole='all'|'sellers'|'buyers';
export type AdminDirectoryUser={
  id:string;username:string;account_verified:boolean;seller_verified:boolean;is_top_seller:boolean;
  seller_role:boolean;buyer_role:boolean;payout_status:'linked-verified'|'linked-unverified'|'sandbox-only'|'not-linked';
  seller_orders:number;seller_gross_cents:number;seller_proceeds_cents:number;platform_fee_cents:number;seller_incomplete:number;
  buyer_orders:number;buyer_gross_cents:number;buyer_spend_cents:number;buyer_incomplete:number;
};
type DirectoryData={total:number;rows:AdminDirectoryUser[]};
type Name={brand:string;model_name:string};
export type AdminListing=Name&{id:string;status:string;created_at:string;price_cents:number;listing_type:string;is_official:boolean;moderated_at:string|null};
type AdminBid={id:number;amount_cents:number;created_at:string;listing:Name|Name[]|null};
type AdminRoom={id:string;title:string;status:string;created_at:string};

export const directoryPageSize=20;
export const activityPageSize=10;
export function directoryRole(value?:string):DirectoryRole{return value==='sellers'||value==='buyers'?value:'all';}
export function directoryPage(value?:string){return value&&/^[1-9][0-9]{0,5}$/.test(value)?Number(value):1;}
export function directoryUser(value?:string){return value&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)?value:null;}

export async function loadAdminUsers(role:DirectoryRole,page:number,userId:string|null=null){
  await requireAdministrator();
  const {data,error}=await admin().rpc('admin_users_earnings_directory',{
    p_filter:userId?'all':role,p_limit:userId?1:directoryPageSize,p_offset:userId?0:(page-1)*directoryPageSize,p_user:userId,
  });
  if(error)throw new Error('Admin user earnings directory unavailable',{cause:error});
  return data as DirectoryData;
}

export async function loadAdminUserActivity(userId:string,pages:{listingPage:number;bidPage:number;roomPage:number}){
  await requireAdministrator();
  if(!directoryUser(userId))throw new Error('Invalid admin directory profile');
  const client=admin();
  const first=(page:number)=>(page-1)*activityPageSize;
  const [listings,bids,rooms]=await Promise.all([
    client.from('sneaker_listings').select('id,brand,model_name,status,created_at,price_cents,listing_type,is_official,moderated_at')
      .eq('seller_id',userId).order('created_at',{ascending:false}).order('id',{ascending:false})
      .range(first(pages.listingPage),first(pages.listingPage)+activityPageSize),
    client.from('bids').select('id,amount_cents,created_at,listing:sneaker_listings(brand,model_name)')
      .eq('bidder_id',userId).order('created_at',{ascending:false}).order('id',{ascending:false})
      .range(first(pages.bidPage),first(pages.bidPage)+activityPageSize),
    client.from('live_streams').select('id,title,status,created_at')
      .eq('seller_id',userId).order('created_at',{ascending:false}).order('id',{ascending:false})
      .range(first(pages.roomPage),first(pages.roomPage)+activityPageSize),
  ]);
  if(listings.error||bids.error||rooms.error)throw new Error('Admin profile activity unavailable',{cause:listings.error??bids.error??rooms.error});
  return {listings:listings.data as AdminListing[],bids:bids.data as AdminBid[],rooms:rooms.data as AdminRoom[]};
}
