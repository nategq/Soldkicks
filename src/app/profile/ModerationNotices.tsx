import Link from 'next/link';
import {db} from '@/lib/server';
import {moderationNoticeCopy,type ModerationNoticeRow} from '@/lib/moderation-notice-policy';

export default async function ModerationNotices({page}:{page?:string}){
  const pageNumber=page&&/^[1-9][0-9]?$/.test(page)?Math.min(51,Number(page)):1;
  const {data:rows,error}=await (await db()).rpc('my_marketplace_moderation_notices',{p_offset:(pageNumber-1)*20});
  const data=Array.isArray(rows)?rows as (ModerationNoticeRow&{created_at:string})[]:[];
  return <section id="account-notices" className="panel min-w-0 space-y-3">
    <h2>Account notices</h2>
    {error?<p role="alert">Account notices are temporarily unavailable.</p>:!data?.length
      ?<p className="muted">No account notices.</p>
      :<ul className="space-y-3">{data.slice(0,20).map(row=>{
        const {title,message}=moderationNoticeCopy(row);
        return <li key={row.audit_id} className="space-y-1 rounded-lg border border-[#006BB6] p-3 wrap-break-word">
          <h3 className="text-base font-semibold text-orange-300">{title}</h3>
          <p className="text-sm">{message}</p>
          <time className="muted text-xs" dateTime={row.created_at}>{new Date(row.created_at).toUTCString()}</time>
        </li>;
      })}</ul>}
    {(!error&&(pageNumber>1||(data?.length??0)>20))&&<nav className="flex flex-wrap items-center gap-2" aria-label="Notice pages">
      {pageNumber>1&&<Link className="button" href={'/profile?view=notices&noticePage='+(pageNumber-1)+'#account-notices'}>Newer notices</Link>}
      {(data?.length??0)>20&&pageNumber<51&&<Link className="button" href={'/profile?view=notices&noticePage='+(pageNumber+1)+'#account-notices'}>Older notices</Link>}
    </nav>}
    <p className="muted text-sm"><Link href="/terms" className="underline">Terms of Service</Link> · <Link href="/contact" className="underline">Contact support</Link></p>
  </section>;
}
