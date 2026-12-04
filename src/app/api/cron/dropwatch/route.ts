import { timingSafeEqual } from 'node:crypto';
import { admin } from '@/lib/server';
import { syncStockX } from '@/lib/dropwatch-stockx-sync';
import { syncSneakerDb } from '@/lib/dropwatch-sneakerdb-sync';
import { discoverDropwatchPhotos } from '@/lib/dropwatch-photo-sync';
import approvedReleases from '@/data/dropwatch-approved.json';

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
  const expected = Buffer.from(`Bearer ${secret}`);
  const provided = Buffer.from(request.headers.get('authorization') ?? '');
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const client = admin();
    const { data, error } = await client.rpc('dropwatch_import_approved', { payload: approvedReleases });
    if (error) throw error;
    let sneakerDb:Awaited<ReturnType<typeof syncSneakerDb>>={status:'unavailable'};
    try { sneakerDb=await syncSneakerDb(client); }
    catch { console.error('DropWatch Sneaker Database sync unavailable'); }
    let stockX:Awaited<ReturnType<typeof syncStockX>>={status:'unavailable'};
    try { stockX=await syncStockX(client); }
    catch { console.error('DropWatch StockX sync unavailable'); }
    let photoCandidates:number|null=null;
    try { photoCandidates=await discoverDropwatchPhotos(client); }
    catch { console.error('DropWatch RSS photo discovery unavailable'); }
    return Response.json({ updated: data, sneakerDb, stockX, photoCandidates });
  } catch {
    console.error('DropWatch approved release sync failed');
    return Response.json({ error: 'Release sync failed' }, { status: 500 });
  } finally {
    await dispatchDropwatchSocial(4);
  }
}
