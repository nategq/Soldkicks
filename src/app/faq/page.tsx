import Link from 'next/link';

export const metadata = { title: 'Frequently asked questions' };

export default function FAQ() {
  return (
    <article className="mx-auto max-w-2xl space-y-6">
      <h1>SoldKicks FAQ</h1>
      <section className="panel space-y-2">
        <h2>What is SoldKicks?</h2>
        <p>SoldKicks is a sneaker marketplace and live-selling platform where you can browse fixed-price pairs, join live sneaker auctions, and discover curated SoldKicks Official Drops from your phone or desktop.</p>
      </section>
      <section className="panel space-y-2">
        <h2>How to Buy on SoldKicks</h2>
        <ul className="list-disc space-y-2 pl-5">
          <li><strong>Browse the homepage and full marketplace.</strong> Find fresh listings from independent sellers on the <Link className="underline" href="/#sneaker-feed">homepage</Link>. Open a seller’s storefront to see their full available inventory, or search the <Link className="underline" href="/marketplace">marketplace</Link> by brand, model, or SKU. Each listing shows its size and price.</li>
          <li><strong>Explore SoldKicks Official Drops.</strong> Look below the live rooms on the homepage for exclusive releases and inventory curated by SoldKicks when a drop is available.</li>
          <li><strong>Join live sneaker auctions.</strong> Open an active <Link className="underline" href="/live-rooms">Live Room</Link> to watch sellers showcase pairs, chat in real time, and place bids before the timer runs out.</li>
          <li><strong>Use secure checkout and follow your order.</strong> When checkout is available, pay through Stripe and check your order in your <Link className="underline" href="/profile">profile</Link>. The order shows tracking after the seller adds it.</li>
        </ul>
      </section>
      <section className="panel space-y-2">
        <h2>How to Sell on SoldKicks</h2>
        <ol className="list-decimal space-y-2 pl-5">
          <li><strong>List faster with SmartScan™.</strong> Select <Link className="underline" href="/sell/post">+ Post Sneakers</Link> and point your camera at the shoe or box. SmartScan™ can identify the sneaker and fill in suggested details for you to review.</li>
          <li><strong>Choose how you sell.</strong> Set a fixed price, schedule a timed auction, or open <Link className="underline" href="/sell/studio">Seller Studio</Link> to host a live auction and talk directly with buyers.</li>
          <li><strong>Get featured automatically.</strong> The homepage features sellers’ newest available fixed-price pairs first. Your listing links to your storefront, where buyers can see all your available pairs.</li>
          <li><strong>Manage your storefront and sales.</strong> Open the <Link className="underline" href="/sell">Seller Dashboard</Link> to view sales, manage shipments, and open your storefront or payout settings.</li>
        </ol>
      </section>
      <section className="panel space-y-2">
        <h2>Platform Features at a Glance</h2>
        <ul className="list-disc space-y-2 pl-5">
          <li><strong>SmartScan™ Visual Recognition.</strong> Scan a sneaker to get suggested listing details.</li>
          <li><strong>Live Video Auctions &amp; Chat.</strong> Watch sellers, bid, and chat in real time.</li>
          <li><strong>Dedicated Seller Storefronts.</strong> Browse every available pair from a seller in one place.</li>
          <li><strong>Fair Homepage Discovery.</strong> See sellers’ newest available pairs before additional listings from the same seller.</li>
          <li><strong>SoldKicks Official Drops.</strong> Discover direct releases and curated inventory from SoldKicks.</li>
          <li><strong>Protected Payments &amp; Order Tracking.</strong> Use Stripe checkout when available and follow your order from your profile.</li>
        </ul>
      </section>
      <section className="panel space-y-2">
        <h2>What can I explore without an account?</h2>
        <p>Browse the <Link className="underline" href="/#sneaker-feed">Sneaker Feed</Link>, read sneaker news on the homepage, and check <Link className="underline" href="/releases">upcoming releases</Link>.</p>
      </section>
      <section className="panel space-y-2">
        <h2>Can I buy or bid without watching a livestream?</h2>
        <p>Yes. Choose Buy Now on a fixed-price pair, or sign in and save a card in your profile to bid on a timed auction. During the beta, checkout uses Stripe test mode.</p>
      </section>
      <section className="panel space-y-2">
        <h2>How do I sell a pair?</h2>
        <p>Complete seller verification in your profile. Under <Link className="underline" href="/sell/post">Post Sneakers</Link>, choose the brand, size, main color, condition, and price and upload 1–8 photos. Model name, SKU, and box status are optional. Choose Other Sneaker to enter a brand yourself. You can sell at a fixed price or run a 24-hour, 3-day, or 7-day auction while offline.</p>
      </section>
      <section className="panel space-y-2">
        <h2>How do I start a broadcast?</h2>
        <p>Post a fixed-price sneaker or queue one for live, then open <Link className="underline" href="/sell/studio">Seller Studio</Link>. Prepare a room, enable your camera and microphone, and check your preview. Select Start Broadcast and pin a sneaker so viewers can buy or bid.</p>
      </section>
      <section className="panel space-y-2">
        <h2>Which sizing system should I use?</h2>
        <p>Use the size printed on the sneaker or box and select its sizing system. US sizes run from 4 to 16 and EU sizes run from 36 to 51, in half-size increments. Buyers see the system and size you select. Brand sizing can vary.</p>
      </section>
      <section className="panel space-y-2">
        <h2>How should I describe the condition and box?</h2>
        <p>Choose brand new for never-worn pairs, like new for lightly worn pairs, or used for pairs with visible wear. Show any wear in your photos. For the box, choose original box and all original accessories, replacement box, or no box. You can leave the box status unspecified.</p>
      </section>
      <section className="panel space-y-2">
        <h2>How do live auctions work?</h2>
        <p>Verified sellers can queue a pair for their live room and show it on camera. When a room is live, open it from the homepage to watch and bid on the featured pair.</p>
      </section>
      <section className="panel space-y-2">
        <h2>How do I get help after a purchase?</h2>
        <p>Open the paid order in your profile to message the seller privately or report a problem directly to SoldKicks. We review claims for missing pairs, damage, suspected counterfeits, and pairs materially different from the listing. You can follow the decision and refund status on the order.</p>
      </section>
    {[["Is SoldKicks free?","Registration and designated early-access features are free, with no monthly membership fee. Real checkout is not enabled; the planned marketplace commission is 7%."],["Will it always be free?","Future paid services may be introduced with appropriate notice and authorization."],["Can I earn money?","Eligible sellers can earn from completed sales once real payments and payouts launch. Earnings are not guaranteed."],["Can overseas sellers join?","International sellers may express interest; actual selling depends on country eligibility, verification, shipping and customs requirements."],["Can I chat during live sales?","Live chat is included and undergoing launch testing."],["Who can review sellers?","Eligible verified purchasers only."],["Are replicas allowed?","Counterfeit goods and unauthorized replicas are prohibited."],["How do I contact support?","Email soldkicksofficial@gmail.com or call (347) 762-4704."]].map(([q,a])=><details key={q} className="panel"><summary className="cursor-pointer font-semibold">{q}</summary><p className="mt-2">{a}</p></details>)}<p><Link className="underline" href="/terms">Terms of Service</Link> · <Link className="underline" href="/privacy">Privacy Policy</Link></p></article>
  );
}
