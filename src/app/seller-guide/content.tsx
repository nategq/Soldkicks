import Link from 'next/link';

export const metadata={title:'SoldKicks Seller Guide',description:'Set up Stripe Connect, list authentic sneakers, go live, and fulfill orders on SoldKicks.'};

export default function SellerGuide() {
  return <article className="mx-auto max-w-3xl space-y-5">
    <h1>SoldKicks Seller Guide</h1>
    <section className="panel space-y-3 leading-relaxed" aria-label="Getting started">
      <h2>Set up to sell</h2>
      <p>Sign up with an email you already use and confirm it. From your <Link className="underline" href="/profile">profile</Link>, choose <strong>Become a Seller</strong> and complete Stripe Connect. Stripe may verify your identity and payout details. Check your seller dashboard for status before you <Link className="underline" href="/sell/post">post a pair</Link> or open <Link className="underline" href="/sell/studio">Live Studio</Link>.</p>
      <p>Stripe handles eligible payouts. The SoldKicks marketplace fee is 7% on independent seller sales. A payout’s timing depends on your Stripe account and the order.</p>
    </section>
    <section className="panel space-y-3 leading-relaxed" aria-label="Listing and fulfilling">
      <h2>List and ship authentic pairs</h2>
      <p>Add clear photos, an accurate condition and a price. Use SmartScan™ to suggest the brand, model or style code, then verify the details yourself. SmartScan does not authenticate sneakers.</p>
      <p>If <strong>Dropship Item</strong> is available on your listing form, give an honest shipping estimate. Keep supplier and cost details in seller tools. Calculate your margin with supplier cost, shipping and applicable fees in mind.</p>
      <p>For supplier-fulfilled orders, the seller is still responsible for authenticity, tracking and buyer support. Use <strong>Fulfill via Supplier</strong> when offered to record the supplier order ID and tracking so the buyer can follow their shipment. Keep all payments on SoldKicks.</p>
    </section>
    <section className="panel space-y-3 leading-relaxed" aria-label="Dropship Supplier Hub">
      <h2>Import from a supplier</h2>
      <p>Open <Link className="underline" href="/sell/studio/dropship-suppliers">Seller Studio → Dropship Suppliers</Link>. Pick an approved shared catalog, upload a CSV, or connect a supported supplier feed. Each catalog entry represents one size and SKU.</p>
      <p>Check the supplier’s stock and authenticity, confirm you can use the photos, and review the price. The calculator subtracts the supplier cost, shipping estimate, and the 7% marketplace fee. It does not include processing fees, tax, returns or other charges. Choose <strong>Import &amp; publish</strong> to add the variant to your storefront.</p>
      <p>Paid live dropship orders appear in the supplier queue. Export the order privately to the designated supplier; never post shipping details in chat. A connected supplier can send tracking through the supported callback, or you can enter it in Orders &amp; Payouts. Independent seller checkout remains in preview until live payouts are enabled.</p>
    </section>
    <section className="panel space-y-3 leading-relaxed" aria-label="Seller communication">
      <h2>Stay in touch with buyers</h2>
      <p>Use the conversation on an order to answer buyer questions. You can also claim an optional <Link className="underline" href="/profile/mail/setup">SoldKicks Mail address</Link> and forward copies to your verified sign-in email. Use <Link className="underline" href="/faq#account-access">Magic Link or Forgot Password</Link> if you lose access to your account.</p>
    </section>
    <p><Link className="underline" href="/seller-agreement">Seller Agreement</Link> · <Link className="underline" href="/buyer-protection">Buyer Protection &amp; Refunds</Link> · <Link className="underline" href="/faq">FAQ</Link></p>
  </article>;
}
