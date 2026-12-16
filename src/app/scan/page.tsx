import {appShareImage} from '@/lib/app-sharing';
import type {Metadata} from 'next';
import InnerBrandSurface from '@/components/InnerBrandSurface';
import PublicScanner from './scanner';
import {viewer} from '@/lib/server';
import {hasSoldKicksAdminAccess} from '@/lib/soldkicks-admin-access.mjs';
import {footwearLibraryEnabled} from '@/lib/footwear-library-rollout';
import {smartScanApprovedReferencesEnabled} from '@/lib/smartscan-reference-scope';

const scanTitle='Free Sneaker Scanner & Shoe Identifier';
const scanDescription='Identify sneakers by appearance, barcode, label or style code with SmartScan. No account needed. Identification does not authenticate a pair.';
export const metadata:Metadata={
  title:scanTitle,
  description:scanDescription,
  openGraph:{title:scanTitle,description:scanDescription,url:'/scan',siteName:'SoldKicks',images:[appShareImage]},
  twitter:{card:'summary_large_image',title:scanTitle,description:scanDescription,images:[appShareImage]},
  alternates:{canonical:'/scan'},
};

export default async function ScanSneakers(){
  const canSaveCatalog=smartScanApprovedReferencesEnabled()&&hasSoldKicksAdminAccess(await viewer());
  return <InnerBrandSurface className="mx-auto min-w-0 max-w-4xl space-y-5 px-3 py-5 sm:px-7 sm:py-8">
    <header data-lookup-page className="space-y-2">
      <p className="text-sm font-bold uppercase tracking-wider text-[#F58426]">SoldKicks SmartScan™</p>
      <h1>Scan Sneakers (Free)</h1>
      <p className="font-semibold">Scan. Identify. Discover.</p>
      <p>Allow camera access and point at a shoe or boot. No label or barcode needed to try a visual match. SmartScan looks for a match automatically. Free catalog identification, no sign-in needed. A match does not prove a pair is authentic.</p>
    </header>
    <PublicScanner autoStart reviewUnmatched canSaveCatalog={canSaveCatalog} libraryLinks={footwearLibraryEnabled()}/>
  </InnerBrandSurface>;
}
