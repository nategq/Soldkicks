import Link from 'next/link';
import {db} from '@/lib/server';

export const metadata={title:'Members',description:'Find SoldKicks members and seller storefronts.',alternates:{canonical:'/members'}};

export default async function Members({searchParams}:{searchParams:Promise<{q?:string;page?:string}>}) {
  const params=await searchParams;
  const q=(params.q??'').trim().replace(/^@/,'').slice(0,100);
  const page=Math.max(1,Math.min(100000,parseInt(params.page??'1',10)||1));
  const start=(page-1)*30;
  let query=(await db()).from('marketplace_profiles').select('username').order('username');
  if(q) query=query.ilike('username','%'+q.replace(/[\\%_]/g,'\\$&')+'%');
  const {data,error}=await query.range(start,start+30);
  if(error) throw error;
  const pageLink=(n:number)=>'/members?'+new URLSearchParams({q,page:String(n)});
  return <section className="mx-auto max-w-2xl space-y-4"><h1>Members</h1>
    <form className="flex items-end gap-2"><label className="min-w-0 grow">Find a member<input type="search" name="q" defaultValue={q} placeholder="Username"/></label><button>Search</button></form>
    {!data.length&&<p>No members found.</p>}
    <ul className="space-y-2">{data.slice(0,30).map(member=><li key={member.username}><Link className="block panel break-all underline" href={'/members/'+encodeURIComponent(member.username)}>@{member.username}</Link></li>)}</ul>
    <nav className="flex gap-4" aria-label="Member pages">{page>1&&<Link href={pageLink(page-1)}>Previous</Link>}{data.length>30&&<Link href={pageLink(page+1)}>Next</Link>}</nav>
  </section>;
}
