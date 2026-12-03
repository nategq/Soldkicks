import Image from 'next/image';
import type {ReactNode} from 'react';

export default function InnerBrandSurface({children,className='',showLogo=false,watermark=true}:{
  children:ReactNode;
  className?:string;
  showLogo?:boolean;
  watermark?:boolean;
}){
  return <div className={`relative isolate min-w-0 rounded-3xl border border-[#006BB6] bg-[linear-gradient(112deg,#006BB6,#005692_70%,#006BB6)] text-white after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:left-[65%] after:-z-10 after:rounded-[inherit] after:bg-[repeating-linear-gradient(120deg,transparent_0_13px,#f5842626_14px_16px)] after:[mask-image:linear-gradient(to_right,transparent,black)] ${className}`}>
    {watermark&&<div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 flex items-center justify-center overflow-hidden rounded-[inherit] px-6 opacity-[0.09]">
      <Image src="/sold-kicks-mark.webp" alt="" width={540} height={272} unoptimized className="h-auto max-w-full object-contain"/>
    </div>}
    {showLogo&&<div className="flex justify-center">
      <Image src="/sold-kicks-mark.webp" alt="SoldKicks" width={540} height={272} unoptimized
        className="h-auto w-full max-w-[18rem] sm:max-w-[22rem]" />
    </div>}
    {children}
  </div>;
}
