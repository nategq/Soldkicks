import type {Metadata} from 'next';
import InnerBrandSurface from '@/components/InnerBrandSurface';
import PublicScanner from './scanner';

export const metadata:Metadata={
  title:'Scan Sneakers Free',
  description:'Use SoldKicks SmartScan to look up sneakers by photo, box barcode, model, or style code. No account needed.',
  alternates:{canonical:'/scan'},
};

export default function ScanSneakers(){
  return <InnerBrandSurface className="mx-auto min-w-0 max-w-4xl space-y-5 px-3 py-5 sm:px-7 sm:py-8">
    <header data-lookup-page className="space-y-2">
      <p className="text-sm font-bold uppercase tracking-wider text-[#F58426]">SoldKicks SmartScan™</p>
      <h1>Scan Sneakers (Free)</h1>
      <p>Scan a sneaker or its box barcode, or search by model or style code. Free lookup only. No sign-in needed.</p>
    </header>
    <PublicScanner/>
  </InnerBrandSurface>;
}
