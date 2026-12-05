import type {Metadata} from 'next';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import InnerBrandSurface from '@/components/InnerBrandSurface';
import {viewer} from '@/lib/server';
import SharedScanner from '../scanner';

export const metadata:Metadata={
  title:'Identify Footwear from a Photo | SoldKicks SmartScan™',
  robots:{index:false,follow:false},
};

export default async function IdentifyFootwearPhoto(){
  if(!await viewer())redirect('/login');
  return <InnerBrandSurface className="mx-auto min-w-0 max-w-4xl space-y-5 px-3 py-5 sm:px-7 sm:py-8">
    <header className="space-y-2">
      <p className="text-sm font-bold uppercase tracking-wider text-[#F58426]">SoldKicks SmartScan™</p>
      <h1>Identify Footwear from a Photo</h1>
      <p>Take a photo or select one from your device. SmartScan analyzes it automatically and searches the same footwear catalog as automatic scanning.</p>
      <div className="flex flex-wrap gap-2">
        <Link href="/scan" className="button min-h-11">SmartScan™ — Automatic Scan</Link>
        <Link href="/profile" className="button min-h-11">Buyer Dashboard</Link>
      </div>
    </header>
    <SharedScanner mode="photo"/>
  </InnerBrandSurface>;
}
