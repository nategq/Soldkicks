import Link from 'next/link';

export const metadata = { title: 'Frequently asked questions' };

export default function FAQ() {
  return (
    <article className="mx-auto max-w-2xl space-y-6">
      <h1>SoldKicks FAQ</h1>
      <p>SoldKicks is a sneakers-only marketplace where collectors can discover upcoming drops, list a pair, and bid in timed or live auctions.</p>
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
        <p>Complete seller verification in your profile. Under <Link className="underline" href="/sell/post">Post Sneakers</Link>, choose the brand, size, main color, and price and upload 1–8 photos. Model name, SKU, condition, and box status are optional. Choose Other Sneaker to enter a brand yourself. You can sell at a fixed price or run a 24-hour, 3-day, or 7-day auction while offline.</p>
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
        <p>Choose brand new for never-worn pairs, like new for lightly worn pairs, or used for pairs with visible wear. Show any wear in your photos. For the box, choose original box and all original accessories, replacement box, or no box. You can leave either field unspecified.</p>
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
