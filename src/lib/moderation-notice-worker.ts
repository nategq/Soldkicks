import 'server-only';
import {admin} from '@/lib/server';
import {notifyMarketplace,type MarketplaceNoticeResult} from './marketplace-notifications';
import {moderationMarketplaceEmail,type ModerationNoticeRow} from './moderation-notice-policy';

type Job=ModerationNoticeRow&{user_id:string;lease:string};

export async function runModerationNoticeWorker(){
  const client=admin();
  const rows=await client.rpc('claim_marketplace_moderation_notices').abortSignal(AbortSignal.timeout(4000));
  if(rows.error)throw new Error('Could not claim moderation notices');
  const jobs=(rows.data??[]) as Job[];
  const counts={claimed:jobs.length,sent:0,retrying:0,skipped:0};
  await Promise.all(jobs.map(async job=>{
    let status:MarketplaceNoticeResult='retry';
    try{status=await notifyMarketplace(moderationMarketplaceEmail(job));}catch{/* retry from the outbox */}
    const result=await client.rpc('finish_marketplace_moderation_notice',{
      p_audit:job.audit_id,p_lease:job.lease,p_result:status,
    }).abortSignal(AbortSignal.timeout(4000));
    if(result.error||!result.data||status==='retry')counts.retrying++;
    else if(status==='sent')counts.sent++;
    else counts.skipped++;
  }));
  return counts;
}
