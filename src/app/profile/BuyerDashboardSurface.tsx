import Image from 'next/image';
import type {ReactNode} from 'react';
import {storefrontLogo} from '@/lib/storefront';

export default function BuyerDashboardSurface({children}:{children:ReactNode}){
  return <section data-buyer-dashboard="" aria-labelledby="buyer-dashboard-title"
    className="relative isolate min-w-0 space-y-4 overflow-hidden rounded-3xl border border-[#006BB6]/65 bg-[linear-gradient(135deg,#102239,#0c111b_65%)] p-4 sm:p-6">
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 flex justify-center px-5 pt-16 opacity-[0.12]">
      <Image src={storefrontLogo} width={540} height={272} alt="" unoptimized className="sticky top-16 h-auto w-full max-w-xl self-start object-contain"/>
    </div>
    {children}
  </section>;
}
