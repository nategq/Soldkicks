import Link from 'next/link';

export const metadata = { title: 'Terms of Service', alternates: { canonical: '/terms' } };

export default function Terms() {
  return (
    <article className="mx-auto max-w-3xl space-y-5">
      <h1>Terms of Service</h1>
      <div className="panel space-y-4 leading-relaxed">
        <p>SoldKicks is an independent sneaker marketplace and release tracker. Release dates and links to brands or retailers are for information only; they can change and don’t guarantee availability. Purchases from another retailer are subject to that retailer’s terms.</p>
        <p>Give accurate account information, protect your sign-in, and follow our <Link className="underline" href="/community-guidelines">Community Guidelines</Link>. Don’t use the site for fraud, harassment, or bid or review manipulation. Marketplace purchases and sales are for adults who can enter a contract.</p>
        <p>Sellers must describe and ship authentic pairs and honor accepted orders, including when a supplier ships on their behalf. See our <Link className="underline" href="/authenticity">Authenticity Policy</Link> and <Link className="underline" href="/seller-agreement">Seller Agreement</Link>. Independent seller onboarding, checkout, and payouts are coming soon. Eligible SoldKicks Official Drops use a separate checkout. Registration is free during early access. We show applicable fees before a transaction. Don’t use real payment details in test checkout.</p>
        <p>If SoldKicks goes down or makes a major service change, we’ll reconcile pending orders so buyers receive their items or a refund, and sellers receive any payouts they’re owed. Refunds and payouts are processed through our payment provider and may take time.</p>
        <p>For order issues, see <Link className="underline" href="/buyer-protection">Buyer Protection &amp; Refunds</Link> or email <a className="underline" href="mailto:support@soldkicks.com">support@soldkicks.com</a>. Nothing here limits any consumer rights you have by law.</p>
      </div>
    </article>
  );
}
