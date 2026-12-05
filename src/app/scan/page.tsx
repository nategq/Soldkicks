import type {Metadata} from 'next';
import InnerBrandSurface from '@/components/InnerBrandSurface';
import PublicScanner from './scanner';

export const metadata:Metadata={
  title:'SoldKicks SmartScan™ | Scan Sneakers Free',
  description:'Use the SoldKicks SmartScan camera to automatically identify sneakers and boots, with optional labels, barcodes, and printed style codes. No account needed.',
  alternates:{canonical:'/scan'},
};

export default function ScanSneakers(){
  return <InnerBrandSurface className="mx-auto min-w-0 max-w-4xl space-y-5 px-3 py-5 sm:px-7 sm:py-8">
    <header data-lookup-page className="space-y-2">
      <p className="text-sm font-bold uppercase tracking-wider text-[#F58426]">SoldKicks SmartScan™</p>
      <h1>Scan Sneakers (Free)</h1>
      <p className="font-semibold">Scan. Identify. Discover.</p>
      <p>Open the camera and point at a sneaker or boot. No label or barcode needed to try a visual match. SmartScan looks for a match automatically. Free lookup only. No sign-in needed.</p>
    </header>
    <PublicScanner/>
  </InnerBrandSurface>;
}
