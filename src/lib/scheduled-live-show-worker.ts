import 'server-only';
import {admin} from '@/lib/server';
import {notifyMarketplace} from '@/lib/marketplace-notifications';
import {showLiveNotice} from '@/lib/scheduled-live-show-copy.mjs';

type Job=Parameters<typeof showLiveNotice>[0];

export async function processScheduledShowAlerts(roomId?:string){
  if(process.env.VERCEL_ENV!=='production'||process.env.SOLDKICKS_NOTIFICATIONS_PAUSED==='true')return;
  const client=admin();
  // One bounded batch per request. Existing signed email cron retries unsent
  // jobs. The canonical transactional transport owns idempotency on retries.
  const {data,error}=await client.rpc('soldkicks_claim_show_emails',{p_room:roomId??null}).abortSignal(AbortSignal.timeout(3000));
  if(error)return;
  await Promise.allSettled(((data??[]) as Job[]).map(async job=>{
    const consent=await client.rpc('soldkicks_should_send_show_email',{
      p_show:job.show_id,p_buyer:job.buyer_id,p_room:job.room_id,
    }).abortSignal(AbortSignal.timeout(2000));
    if(consent.error||consent.data!==true)return;
    const copy=showLiveNotice(job);
    if(copy&&await notifyMarketplace(copy)==='retry')return;
    const result=await client.rpc('soldkicks_finish_show_email',{p_show:job.show_id,p_buyer:job.buyer_id})
      .abortSignal(AbortSignal.timeout(3000));
    if(result.error)console.warn('Could not acknowledge scheduled show alert.');
  }));
}
