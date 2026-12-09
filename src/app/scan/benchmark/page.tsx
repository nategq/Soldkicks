import {notFound} from 'next/navigation';
import Link from 'next/link';
import ExactBenchmark from './exact-benchmark';

export const dynamic='force-dynamic';

export default function SmartScanBenchmark(){
  if(process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!=='soldkicks-smartscan-upgrade'
    ||process.env.NEXT_PUBLIC_SUPABASE_URL!=='https://uorfkmptxsgwdkezacyc.supabase.co')notFound();
  return <main className="mx-auto max-w-2xl space-y-4 p-5">
    <h1>SmartScan iPhone benchmark</h1>
    <p>This Sandbox test measures browser-to-catalog time for three approved styles and one known miss. It does not use the camera, collect photos, or record results on a server.</p>
    <p>Run once in iPhone Safari, then share the displayed results. The first request is listed separately from the warm samples.</p>
    <ExactBenchmark/>
    <Link href="/scan" className="underline">Open SmartScan for the separate camera accuracy check</Link>
  </main>;
}
