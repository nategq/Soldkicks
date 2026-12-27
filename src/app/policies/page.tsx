import Link from 'next/link';
import {policyPanels} from '@/lib/info-panels';

export const metadata={title:'SoldKicks Policies',alternates:{canonical:'/policies'}};

export default function Policies(){
  return <article className="mx-auto max-w-3xl space-y-5">
    <h1>SoldKicks Policies</h1>
    <ul className="panel grid gap-3">
      {Object.entries(policyPanels).map(([href,title])=><li key={href}><Link href={href} className="inline-flex min-h-11 items-center underline">{title}</Link></li>)}
    </ul>
  </article>;
}
