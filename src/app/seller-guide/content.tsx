import {appShareImage} from '@/lib/app-sharing';
import Link from 'next/link';
import {sellerSetupPath,sellerSetupSteps} from '@/lib/seller-entry.mjs';

const sellerTitle='How to Sell Sneakers Online: Seller Guide';
const sellerDescription='Learn how SoldKicks seller setup, sneaker listings and boutique storefronts work. Check enrollment availability and review planned fees and shipping steps.';
export const metadata={title:sellerTitle,description:sellerDescription,alternates:{canonical:'/seller-guide'},
  openGraph:{title:sellerTitle,description:sellerDescription,url:'/seller-guide',siteName:'SoldKicks',images:[appShareImage]},
  twitter:{card:'summary_large_image' as const,title:sellerTitle,description:sellerDescription,images:[appShareImage]}};

export default function SellerGuide({inDrawer=false}:{inDrawer?:boolean}) {
  return <article className="mx-auto max-w-3xl space-y-5">
    <h1>SoldKicks Seller Guide</h1>
    <section className="panel space-y-3 leading-relaxed" aria-label="Getting started">
      <h2>Set up to sell</h2>
      <p>Public independent seller setup, checkout, and payouts are not enabled yet. You can sign in with your existing SoldKicks account to check your seller status. Test setup does not enable real payments or payouts.</p>
      <a className="button primary inline-flex min-h-11 items-center font-bold" href={sellerSetupPath}>Check my Seller Setup</a>
      <p>New to SoldKicks? <Link className="underline" href="/signup">Create an account</Link>. Seller approval is separate from account registration.</p>
      <ol className="list-inside list-decimal space-y-1 text-sm" aria-label="Seller setup steps">{sellerSetupSteps.map(step=><li key={step}>{step}</li>)}</ol>
      <p>For future U.S. independent seller sales, the planned SoldKicks marketplace fee is <strong>7% per sale</strong>. Stripe processing is separate: <a className="underline" href="https://stripe.com/pricing">Stripe’s standard U.S. estimate</a> is <strong>2.9% + $0.30</strong> per successful domestic card payment. Actual rates may vary, and payout timing is not guaranteed. Independent listings marked <strong>Preview</strong> don’t take real payments; eligible <Link className="underline" href="/faq#official-drops-checkout">Official Drops</Link> use a separate checkout.</p>
    </section>
    <section className="panel space-y-3 leading-relaxed" id={inDrawer?'drawer-storefront-layout':'storefront-layout'} data-info-anchor={inDrawer?'storefront-layout':undefined} aria-label="Your public storefront">
      <h2>Share your storefront and go live</h2>
      <p>Share <strong>soldkicks.com/@yourhandle</strong> so guests can browse your listings. When shoppers tap one of your sneakers in the Marketplace, it opens highlighted in your storefront. Your Live Room is separate and focuses on the broadcast, chat, and current item or auction. Viewers can tap <strong>Visit storefront</strong> to shop your catalog.</p>
      <p>To broadcast, choose <strong>Go Live</strong> in the Seller menu or open <Link className="underline" href="/sell/studio">Seller Studio</Link>. Under <strong>Storefront live video layout</strong>, choose Top-right, Top-left, or Top banner, then save. The video appears on your shop only while you’re live.</p>
    </section>
    <section className="panel space-y-3 leading-relaxed" aria-label="Listing and fulfilling">
      <h2>List and ship authentic pairs</h2>
      <p>Choose <strong>Men’s</strong> or <strong>Women’s</strong> in Footwear sizing, then enter the exact US or EU size printed on the shoe or box. The women’s size chart is there if you need a comparison. A conversion does not change the size buyers are ordering.</p>
      <p>Add clear photos, an accurate condition and a price. Use SmartScan™ to suggest the brand, model or style code, then verify the details yourself. SmartScan does not authenticate sneakers.</p>
      <p>In <Link className="underline" href="/sell/post">Post Sneakers</Link>, choose <strong>Buy Now</strong> or <strong>Open for Bids</strong>. Set a starting bid and a timer from 30 seconds to 7 days. To publish while you’re offline, choose a date and time. The timer starts when the listing opens, even if you’re offline. We send a private drop notification in My Listings and an email to your verified address. Bid Settings lets you end an open bid early or turn private questions on or off; questions are off by default. Use <Link className="underline" href="/sell?view=listings">My Listings</Link> to relist a closed bid. Storefront bids are in Preview and do not collect payment.</p>
      <p>If <strong>Dropship Item</strong> is available on your listing form, give an honest shipping estimate. Keep supplier and cost details in seller tools. Calculate your margin with supplier cost, shipping and applicable fees in mind.</p>
      <p>For supplier-fulfilled orders, the seller is still responsible for authenticity, tracking and buyer support. Use <strong>Fulfill via Supplier</strong> when offered to record the supplier order ID and tracking so the buyer can follow their shipment. Keep all payments on SoldKicks.</p>
    </section>
    <section className="panel space-y-3 leading-relaxed" id={inDrawer?'drawer-supplier-hub':'supplier-hub'} data-info-anchor={inDrawer?'supplier-hub':undefined} aria-label="Dropship Supplier Hub">
      <h2>Import from a supplier</h2>
      <p>Open <Link className="underline" href="/sell/studio/dropship-suppliers">Seller Studio → Dropship Suppliers</Link>. Pick an approved shared catalog, upload the <a className="underline" href="/supplier-catalog-template.csv" download>CSV template</a>, or connect a supported supplier feed. Each catalog entry represents one size and SKU.</p>
      <p>Check the supplier’s stock and authenticity, confirm you can use the photos, and review the price. Treat the calculator as an estimate, not a promise of profit. Review supplier cost, shipping, applicable marketplace and processing fees, taxes, returns, and any other expenses before you set a price. Choose <strong>Import &amp; publish</strong> to add the variant to your storefront.</p>
      <p>Paid live dropship orders appear in the supplier queue. Export the order privately to the designated supplier; the hub does not place supplier orders for you. Never share buyer shipping details in chat. A connected supplier can send tracking back to SoldKicks, or you can enter it in Orders &amp; Payouts.</p>
    </section>
    <section className="panel space-y-3 leading-relaxed" aria-label="Seller communication">
      <h2>Stay in touch with buyers</h2>
      <p>Use the conversation on an order to answer buyer questions. You can also claim an optional <Link className="underline" href="/profile/mail/setup">SoldKicks Mail address</Link> and forward copies to your verified sign-in email. Use <Link className="underline" href="/faq#account-access">Magic Link or Forgot Password</Link> if you lose access to your account.</p>
    </section>
    <p><Link className="underline" href="/seller-agreement">Seller Agreement</Link> · <Link className="underline" href="/buyer-protection">Buyer Protection &amp; Refunds</Link> · <Link className="underline" href="/faq">FAQ</Link></p>
  </article>;
}
