import 'server-only';
import {admin,db} from '@/lib/server';
import {notifyMarketplace} from '@/lib/marketplace-notifications';
import {storefrontDropMessage,storefrontDropNotice,storefrontDropPath} from '@/lib/storefront-drop-policy';

type Job={listing_id:string;seller_id:string;published_at:string;ends_at:string;lease_token:string};
type NoticeRow={listing_id:string;seller_id:string;published_at:string;ends_at:string};

export async function runStorefrontDropWorker(){
  const client=admin();
  const result=await client.rpc('claim_storefront_scheduled_drops',{p_limit:8}).abortSignal(AbortSignal.timeout(4000));
  if(result.error)throw new Error('Could not claim scheduled storefront drops');
  const jobs=(result.data??[]) as Job[];
  const counts={claimed:jobs.length,sent:0,retrying:0,skipped:0};
  await Promise.all(jobs.map(async job=>{
    let status:'sent'|'retry'|'skipped'='retry';
    try{
      const current=await client.from('sneaker_listings').select('seller_id,status,ends_at')
        .eq('id',job.listing_id).abortSignal(AbortSignal.timeout(4000)).maybeSingle();
      if(current.error)throw current.error;
      status=current.data?.seller_id===job.seller_id&&current.data.status==='active'
        &&current.data.ends_at&&Date.parse(current.data.ends_at)>Date.now()&&Date.parse(job.ends_at)>Date.now()
        ?await notifyMarketplace(storefrontDropNotice(job.listing_id,job.seller_id))
        :'skipped';
    }catch{/* A corrupted or temporary response stays pending for the next attempt. */}
    const finish=await client.rpc('finish_storefront_scheduled_drop',{
      p_listing:job.listing_id,p_lease:job.lease_token,p_result:status,
    }).abortSignal(AbortSignal.timeout(4000));
    if(finish.error||!finish.data){counts.retrying++;return;}
    if(status==='sent')counts.sent++;
    else if(status==='skipped')counts.skipped++;
    else counts.retrying++;
  }));
  return counts;
}

export async function readStorefrontDropInbox(){
  const result=await (await db()).rpc('my_storefront_drop_notifications');
  if(result.error)throw new Error('Scheduled storefront drop notifications could not be read');
  return ((result.data??[]) as NoticeRow[]).map(item=>({
    listingId:item.listing_id,message:storefrontDropMessage,href:storefrontDropPath(item.listing_id,item.seller_id),
    publishedAt:item.published_at,endsAt:item.ends_at,
  }));
}
