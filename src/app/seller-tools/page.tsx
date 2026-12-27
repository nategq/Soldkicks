import type { Metadata } from 'next';
import Link from 'next/link';
import ListingCheck from '@/components/ListingCheck';

export const metadata: Metadata = {
  title: 'Seller Tools',
  description: 'Find SmartScan, listing tools, and seller account setup on SoldKicks.',
  alternates: { canonical: '/seller-tools' },
};

const sellerTools = [
  { title: 'SoldKicks SmartScan™', description: 'Identify a sneaker from its appearance, barcode, or label. Check the match before creating a listing.', href: '/scan', action: 'Open SmartScan' },
  { title: 'Footwear Library™', description: 'Look up verified models, colorways, and style codes before you list.', href: '/footwear-library', action: 'Search the library' },
  { title: 'Listing tools', description: 'Create listings or manage the inventory on your existing seller account.', href: '/sell/post', action: 'Open listing tools' },
  { title: 'Seller account', description: 'Check whether seller onboarding is open for your existing SoldKicks account.', href: '/profile?view=seller', action: 'Seller account & onboarding' },
] as const;

export default function SellerToolsPage(){
  return <div className="mx-auto max-w-5xl space-y-6 py-4">
    <header className="space-y-2">
      <h1>SoldKicks Seller Tools</h1>
      <p className="muted">Identify what you sell, check your listing details, and manage your seller account.</p>
    </header>
    <section aria-label="Available seller tools" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
      {sellerTools.map(tool=><article key={tool.href} className="panel flex min-w-0 flex-col items-start gap-2">
        <h2 className="text-lg">{tool.title}</h2>
        <p className="muted text-sm">{tool.description}</p>
        <Link href={tool.href} className="button mt-auto min-h-11">{tool.action}</Link>
      </article>)}
    </section>
    <ListingCheck/>
    <section className="panel space-y-2" aria-labelledby="seller-supplier-heading">
      <h2 id="seller-supplier-heading">Supplier catalog</h2>
      <p className="muted text-sm">Tradegrid+ is not connected. Eligible sellers can still open the existing supplier workspace, but no Tradegrid inventory is published automatically.</p>
      <Link href="/sell/studio/dropship-suppliers" className="button min-h-11">Open supplier workspace</Link>
    </section>
    <section className="panel space-y-2" aria-labelledby="seller-automation-heading">
      <h2 id="seller-automation-heading">AI Agents &amp; Code Bots</h2>
      <p className="muted text-sm">Not available on SoldKicks yet. No agents, code bots, or third-party model connections are enabled here.</p>
    </section>
  </div>;
}
