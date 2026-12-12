import Image from 'next/image';
import Link from 'next/link';
import type {ReactNode} from 'react';

export default function ProductPreviewCard({href,title,photo,metadata,details,status,price,secondary=false,timed=false,exposure,actionHint}:{
  href:string;title:string;photo?:string|null;metadata:ReactNode;details?:string;status:ReactNode;
  price:string;secondary?:boolean;timed?:boolean;exposure?:'listing';actionHint?:string;
}){
  return <article className={'relative grid min-w-0 overflow-hidden rounded-xl border border-[#006BB6]/60 bg-zinc-950/90 transition-colors hover:border-[#F58426] focus-within:border-[#F58426] '+(secondary?'grid-cols-[minmax(4.75rem,28%)_minmax(0,1fr)]':'grow grid-rows-[auto_1fr]')}>
    <div className="relative aspect-square min-w-0 overflow-hidden bg-zinc-900">
      {photo?<Image unoptimized fill sizes={secondary?'(max-width: 767px) 28vw, 220px':'(max-width: 639px) 50vw, (max-width: 1023px) 32vw, 20vw'} src={photo} alt="" className="object-cover" loading="lazy"/>:
        <span className="grid h-full place-items-center p-1 text-center text-[11px] text-zinc-300">No image</span>}
      {!secondary&&<span className={'absolute left-1 top-1 max-w-[calc(100%-0.5rem)] truncate rounded-full border bg-zinc-950/95 px-2 py-0.5 text-[11px] font-bold '+(timed?'border-[#F58426]/70 text-orange-200':'border-[#006BB6]/85 text-sky-200')}>{status}</span>}
    </div>
    <div className="min-w-0 space-y-0.5 self-center px-2 py-2.5 sm:px-3">
      {secondary&&<span className={'mb-0.5 block w-fit max-w-full truncate rounded-full border px-2 py-0.5 text-[11px] font-bold '+(timed?'border-[#F58426]/70 text-orange-200':'border-[#006BB6]/85 text-sky-200')}>{status}</span>}
      <h3 className="truncate text-sm font-bold leading-snug" title={title}>
        <Link href={href} prefetch={false} data-exposure={exposure} className="after:absolute after:inset-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F58426]">{title}</Link>
      </h3>
      <p className="muted truncate text-xs" title={details}>{metadata}</p>
      <p className="truncate font-black tabular-nums text-[#F58426]">{price}</p>
      {actionHint&&<p className="text-xs leading-relaxed text-zinc-300">{actionHint}</p>}
    </div>
  </article>;
}
