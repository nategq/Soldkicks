import { timingSafeEqual } from 'node:crypto';
import { admin } from '@/lib/server';
import approvedReleases from '@/data/dropwatch-approved.json';

import {dispatchDropwatchSocial} from '@/lib/dropwatch-social';

export const maxDuration = 60;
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
    const { data, error } = await admin().rpc('dropwatch_import_approved', { payload: approvedReleases });
    if (error) throw error;
    return Response.json({ updated: data });
  } catch {
    console.error('DropWatch approved release sync failed');
    return Response.json({ error: 'Release sync failed' }, { status: 500 });
  } finally {
    await dispatchDropwatchSocial(4);
  }
}
