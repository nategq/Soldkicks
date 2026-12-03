import Image from 'next/image';

const defaultPromo='🔥 Live Auction — Bid Now!';

export default function LiveAuctionPill({endsAt,now,promo}:{endsAt:string|null;now:number|null;promo?:string}){
  const seconds=endsAt&&now!==null?Math.max(0,Math.ceil((Date.parse(endsAt)-now)/1000)):null;
  if(seconds===0 || (endsAt && seconds===null)) return null;
  const final=seconds!==null&&seconds<=5;
  const timer=seconds===null?'Open':Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  return <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-2">
    <div className={'flex max-w-[72%] items-center gap-1.5 rounded-full border border-white/30 bg-black/55 px-2 py-1 text-xs font-semibold text-white shadow-sm sm:max-w-sm'+
      (final?' border-orange-400/80 motion-safe:animate-pulse':'')}>
      <Image src="/sold-kicks-mark.webp" alt="SoldKicks" width={44} height={22} unoptimized className="h-4 w-auto shrink-0"/>
      <span className="truncate" title={promo||defaultPromo}>{promo||defaultPromo}</span>
      <span className={'shrink-0 tabular-nums'+(final?' text-orange-300':'')} role="timer" aria-label="Live auction countdown">{timer}</span>
    </div>
  </div>;
}
