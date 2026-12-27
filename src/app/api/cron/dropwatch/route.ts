import { timingSafeEqual } from 'node:crypto';
import { admin } from '@/lib/server';
import { syncStockX, syncStockXBackfill, syncStockXScheduled } from '@/lib/dropwatch-stockx-sync';
import { syncSneakerDb } from '@/lib/dropwatch-sneakerdb-sync';
import { discoverDropwatchPhotos } from '@/lib/dropwatch-photo-sync';
import approvedReleases from '@/data/dropwatch-approved.json';
import reportedReleases from '@/data/dropwatch-reported-releases.json';
import {reportedVotePayload} from '@/lib/dropwatch-reported-calendar';
import {easternCalendarDay} from '@/lib/dropwatch-calendar';
import {footwearCommunityEnabled} from '@/lib/footwear-community-environment';

import {dispatchDropwatchSocial} from '@/lib/dropwatch-social';

export const maxDuration = 90;
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  // Vercel sends this header only for the production cron request. A caller
  // imitating the scheduler's User-Agent does not receive elevated access.
  const secret = process.env.CRON_SECRET;
  if (process.env.VERCEL_ENV !== 'production' || !secret) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
  const provided = Buffer.from(request.headers.get('authorization') ?? '');
  const equals=(value:string)=>{
    const expected=Buffer.from(value);
    return provided.length===expected.length&&timingSafeEqual(provided,expected);
  };
  const operator=process.env.DROPWATCH_ONE_OFF_SYNC ?? '';
  const expiry=Number(operator.split('.')[0]);
  const now=Math.floor(Date.now()/1000);
  const manual=/^\d{10}\.[a-f0-9]{64}$/.test(operator)&&expiry>now&&expiry-now<=1800&&equals('DropWatchManual '+operator);
  if (!manual&&!equals('Bearer '+secret)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  // Secondary 9:30 a.m. ET check (30 14 * * * UTC): cheap, idempotent work
  // only — approved-feed import, reported-vote sync and RSS photo discovery.
  // It never calls the RapidAPI providers, so it cannot double-spend the
  // daily/rolling provider budgets claimed by the primary 4 a.m. ET run.
  const secondary=new URL(request.url).searchParams.get('check')==='secondary';
  try {
    const client = admin();
    const { data, error } = await client.rpc('dropwatch_import_approved', { payload: approvedReleases });
    if (error) throw error;
    let reportedVotes:number|null=null;
    if(footwearCommunityEnabled())try {
      const payload=reportedVotePayload(reportedReleases,easternCalendarDay(new Date()),approvedReleases.map(row=>row.style_code_sku));
      const {data,error}=await client.rpc('footwear_community_sync_reported',{p_payload:payload}).abortSignal(AbortSignal.timeout(4000));
      if(error)throw error; reportedVotes=Number(data??0);
    }catch{console.error('DropWatch reported voting registry sync unavailable');}
    let sneakerDb:Awaited<ReturnType<typeof syncSneakerDb>>={status:'unavailable'};
    try { sneakerDb=manual?{status:'skipped-one-off'}:secondary?{status:'skipped-secondary-check'}:await syncSneakerDb(client); }
    catch { console.error('DropWatch Sneaker Database sync unavailable'); }
    let stockX:Awaited<ReturnType<typeof syncStockX>>|Awaited<ReturnType<typeof syncStockXBackfill>>|Awaited<ReturnType<typeof syncStockXScheduled>>={status:'unavailable'};
    try {
      stockX=secondary?{status:'skipped-secondary-check'}
        :manual&&request.headers.get('x-dropwatch-backfill')==='1'
        ?await syncStockXBackfill(client)
        :manual?await syncStockX(client,new Date(),true):await syncStockXScheduled(client);
    }
    catch { console.error('DropWatch StockX sync unavailable'); }
    let photoCandidates:number|null=null;
    try { photoCandidates=await discoverDropwatchPhotos(client); }
    catch { console.error('DropWatch RSS photo discovery unavailable'); }
    return Response.json({ check: secondary?'secondary':'primary', updated: data, sneakerDb, stockX, photoCandidates, reportedVotes });
  } catch {
    console.error('DropWatch approved release sync failed');
    return Response.json({ error: 'Release sync failed' }, { status: 500 });
  } finally {
    if(!manual)await dispatchDropwatchSocial(4);
  }
}
