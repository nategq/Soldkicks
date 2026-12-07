import {processOrderNoticeRetries} from '@/lib/email';
import {processMarketplaceEvents} from '@/lib/marketplace-event-worker';
import {admin} from '@/lib/server';
import {dollars} from '@/lib/market';
import {emailCronAuthorized,emailLink,renderDropWatchReminder,sendDropWatchEmail} from '@/lib/dropwatch-email';

export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=90;
type Job={job_id:string;subscription_id:string;kind:'day-before'|'hour-before'|'launch-day';email:string;release_id:string;
  brand:string;model_name:string;style_code_sku:string;release_at:string|null;release_date:string};
const formatter=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',dateStyle:'medium',timeStyle:'short'});
const dayFormat=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'long'});

const subjectPrefix:Record<Job['kind'],string>={
  'day-before':'Upcoming in about 24 hours: ',
  'hour-before':'Upcoming in about an hour: ',
  'launch-day':'Drop day: ',
};

export async function POST(request:Request){
  if(process.env.VERCEL_ENV!=='production'||!emailCronAuthorized(request.headers.get('authorization'))){
    return new Response(null,{status:401});
  }
  const marketplace=Promise.allSettled([processMarketplaceEvents(),processOrderNoticeRetries()]);
  const client=admin();
  const {data,error}=await client.rpc('dropwatch_claim_email_alerts').abortSignal(AbortSignal.timeout(5000));
  if(error){await marketplace;return Response.json({error:'Unable to claim alerts'},{status:503});}
  const jobs=(data??[]) as Job[];
  let accepted=0;
  for(const job of jobs){
    const {data:current}=await client.from('dropwatch_email_subscriptions').select('id').eq('id',job.subscription_id)
      .is('removed_at',null).not('confirmed_at','is',null).abortSignal(AbortSignal.timeout(2000)).maybeSingle();
    if(!current)continue;
    const {data:release}=await client.from('releases').select('retail_price_cents,release_at,release_date')
      .eq('id',job.release_id).eq('published',true).eq('status','confirmed').abortSignal(AbortSignal.timeout(2000)).maybeSingle();
    if(!release||release.release_at!==job.release_at||release.release_date!==job.release_date)continue;
    const unsubscribe=emailLink('unsubscribe',job.subscription_id);
    const launch=job.release_at?formatter.format(new Date(job.release_at))+' ET':dayFormat.format(new Date(job.release_date))+' (time not announced)';
    const name=(job.brand+' '+job.model_name).replace(/[\r\n]+/g,' ');
    const shoe=name+' • '+job.style_code_sku;
    const timing='Launch: '+launch;
    const msrp=typeof release.retail_price_cents==='number'?'U.S. MSRP: '+dollars(release.retail_price_cents):'';
    const content=renderDropWatchReminder({
      subject:(job.kind==='launch-day'&&job.release_at?'Dropping now: ':subjectPrefix[job.kind])+name,
      releaseId:job.release_id,shoe,timing,msrp,unsubscribe,
    });
    if(content&&await sendDropWatchEmail({to:job.email,...content,idempotency:'dropwatch-alert-'+job.job_id,unsubscribe})){
      accepted++;
      const {error:saveError}=await client.from('dropwatch_email_jobs').update({sent_at:new Date().toISOString()}).eq('id',job.job_id)
        .abortSignal(AbortSignal.timeout(2000));
      if(saveError)console.error('DropWatch email delivery receipt not saved');
    }
  }
  await marketplace;
  return Response.json({claimed:jobs.length,accepted},{headers:{'Cache-Control':'no-store'}});
}
