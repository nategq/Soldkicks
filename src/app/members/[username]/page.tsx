import Link from 'next/link';
import {notFound} from 'next/navigation';
import {db} from '@/lib/server';
import type {Metadata} from 'next';

export async function generateMetadata({params}:{params:Promise<{username:string}>}):Promise<Metadata>{
  const {username}=await params;
  return {title:'@'+username+' Reviews',description:'Buyer reviews for @'+username+' on SoldKicks.',alternates:{canonical:'/members/'+encodeURIComponent(username)}};
}

export default async function Member({params,searchParams}:{params:Promise<{username:string}>;searchParams:Promise<{page?:string}>}) {
  const {username}=await params;
  const client=await db();
  const member=await client.from('marketplace_profiles').select('id,username').eq('username',username).maybeSingle();
  if(member.error) throw member.error;
  if(!member.data) notFound();
  const page=Math.max(1,Math.min(100000,parseInt((await searchParams).page??'1',10)||1));
  const start=(page-1)*20;
  const {data,error}=await client.from('seller_reviews').select('rating,body,test_purchase,created_at')
    .eq('seller_id',member.data.id).order('created_at',{ascending:false}).range(start,start+20);
  if(error) throw error;
  return <article className="mx-auto max-w-2xl space-y-5"><Link href="/members">← Members</Link>
    <h1 className="break-all">@{username}</h1><Link href={'/sellers/'+member.data.id} className="button">View storefront</Link><h2>Buyer reviews</h2>
    {!data.length&&<p>No reviews on this page.</p>}
    {data.slice(0,20).map((review,i)=><section className="panel space-y-2" key={i}>
      <strong>{review.rating} / 5</strong> · {review.test_purchase?'Beta test purchase':'Verified purchase'}
      <p className="break-words whitespace-pre-wrap">{review.body}</p></section>)}
    <nav className="flex gap-4" aria-label="Review pages">{page>1&&<Link href={'?page='+(page-1)}>Previous</Link>}{data.length>20&&<Link href={'?page='+(page+1)}>Next</Link>}</nav>
  </article>;
}