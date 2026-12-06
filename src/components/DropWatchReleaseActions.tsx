import Link from 'next/link';
import {releaseActionLinks,type ReleaseActionIdentity} from '@/lib/dropwatch-release-actions';

export const alreadyReleasedPrompt='Already Released — Find Nearby Stock, Shop SoldKicks, or List Your Pair.';

export default function DropWatchReleaseActions({drop,released,compact=false,official,detail=false}:{
  drop:ReleaseActionIdentity;released:boolean;compact?:boolean;official?:{url:string;label:string}|null;detail?:boolean;
}){
  const links=releaseActionLinks(drop);
  const linkClass='inline-flex min-h-10 items-center rounded-md text-blue-100 underline underline-offset-2 hover:text-[#ffac63] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F58426] wrap-break-word';
  const content=<nav className={compact?'grid gap-0.5 text-xs':'flex flex-wrap gap-x-4 gap-y-1 text-sm'} aria-label={'Actions for '+drop.model_name}>
    {official&&<a className={linkClass} href={official.url} target="_blank" rel="noopener noreferrer">{official.label} <span aria-hidden="true" className="ml-1">↗</span></a>}
    <Link className={linkClass} href={detail?'#where-to-buy':links.nearby}>Where to Buy / Nearby Stores on Map</Link>
    <Link className={linkClass} href={links.marketplace}>Check SoldKicks Marketplace</Link>
    <Link className={linkClass} href={detail?'#drop-alerts':links.alerts}>My Drop Alert</Link>
    <Link className={linkClass} href={links.sell} prefetch={false}>List / Sell Your Pair</Link>
  </nav>;
  return <div className="min-w-0 space-y-1 border-t border-[#006BB6]/50 p-2 sm:p-3">
    {released&&<p className={compact?'text-xs text-[#ffac63]':'text-sm font-semibold text-[#ffac63]'}>{alreadyReleasedPrompt}</p>}
    {compact?<details><summary className="min-h-10 cursor-pointer py-2 text-xs font-semibold text-blue-100">Release actions</summary>{content}</details>:content}
  </div>;
}
