import VerifiedBuyerReviews from '@/components/VerifiedBuyerReviews';
import {verifiedBuyerReviews} from '@/lib/verified-buyer-review-server';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {db} from '@/lib/server';

export default async function Member({params,searchParams}:{params:Promise<{username:string}>;searchParams:Promise<{page?:string}>}) {
  const {username}=await params;
  const client=await db();
  const member=await client.from('marketplace_profiles').select('id,username').eq('username',username).maybeSingle();
  if(member.error) throw member.error;
  if(!member.data) notFound();
  const page=Math.max(1,Math.min(101,parseInt((await searchParams).page??'1',10)||1));
  const start=(page-1)*20;
  const reviews=await verifiedBuyerReviews(client,{official:false,sellerId:member.data.id},start);
  return <article className="mx-auto max-w-2xl space-y-5"><Link href="/members">← Members</Link>
    <h1 className="break-all">@{username}</h1><Link href={'/sellers/'+member.data.id} className="button">View storefront</Link>
    <VerifiedBuyerReviews page={reviews}/>
    {reviews&&<nav className="flex gap-4" aria-label="Review pages">{page>1&&<Link href={'?page='+(page-1)}>Previous</Link>}
      {page<101&&reviews.count>start+20&&<Link href={'?page='+(page+1)}>Next</Link>}</nav>}
  </article>;
}
