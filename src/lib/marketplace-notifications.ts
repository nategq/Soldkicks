import 'server-only';
import {admin} from '@/lib/server';
import {soldKicksTransactionalSender} from './soldkicks-transactional-sender.mjs';
import {marketplaceNoticeKey,renderMarketplaceNotice,type MarketplaceNotice} from '@/lib/marketplace-notification-policy';

export type MarketplaceNoticeResult='sent'|'skipped'|'retry';

export async function notifyMarketplace(notice:MarketplaceNotice):Promise<MarketplaceNoticeResult>{
  if(process.env.VERCEL_ENV!=='production')return 'skipped';
  if(process.env.SOLDKICKS_NOTIFICATIONS_PAUSED==='true')return 'retry';
  const hash=marketplaceNoticeKey(notice);
  const content=renderMarketplaceNotice(notice);
  if(!hash||!content)return 'skipped';
  const key=process.env.RESEND_API_KEY?.trim();
  const sender=soldKicksTransactionalSender(process.env.RESEND_FROM_EMAIL);
  if(!key||!sender){console.error('Marketplace notification sender is not configured');return 'retry';}

  try{
    const client=admin();
    const lookup=await client.auth.admin.getUserById(notice.userId);
    if(lookup.error){
      if(lookup.error.status===404)return 'skipped';
      throw new Error('Recipient lookup failed');
    }
    const user=lookup.data.user;
    const email=user?.email?.trim();
    if(!user?.email_confirmed_at||!email||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)||email.toLowerCase().endsWith('@soldkicks.com'))return 'skipped';
    const {data,error}=await client.rpc('soldkicks_reserve_marketplace_notice',{p_notice:hash});
    if(error)throw new Error('Notification reservation failed');
    if(data==='sent')return 'sent';
    if(data==='expired')return 'skipped';
    if(data!=='reserved')return 'retry';

    const res=await fetch('https://api.resend.com/emails',{
      method:'POST',
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':'soldkicks/transaction/'+hash},
      body:JSON.stringify({...content,...sender,to:[email]}),
      signal:AbortSignal.timeout(6000),
    });
    if(!res.ok){
      console.warn('Marketplace notification rejected',notice.kind,res.status);
      return res.status===429||res.status===408||res.status===409||res.status>=500?'retry':'skipped';
    }
    const receipt=await res.json().catch(()=>null);
    if(typeof receipt?.id!=='string'||!receipt.id)return 'retry';
    const mark=await client.from('soldkicks_marketplace_notice_ledger').update({accepted_at:new Date().toISOString()})
      .eq('notice_key',hash).is('accepted_at',null);
    if(mark.error)throw new Error('Notification receipt could not be saved');
    return 'sent';
  }catch{
    console.error('Marketplace notification delivery not confirmed',notice.kind);
    return 'retry';
  }
}
