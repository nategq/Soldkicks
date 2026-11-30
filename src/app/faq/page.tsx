import Link from 'next/link';

export const metadata = { title: 'Frequently asked questions' };

export default function FAQ() {
  return (
    <article className="mx-auto max-w-2xl space-y-6">
      <h1>Sold Kicks FAQ</h1>
      <p>Sold Kicks is a sneakers-only marketplace where collectors can discover upcoming drops, list a pair, and bid in timed or live auctions.</p>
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
        <p>Complete seller verification in your profile. Under <Link className="underline" href="/sell/post">Post Sneakers</Link>, add the SKU, size, condition, box details, and at least four photos. Set a fixed price or run an auction for 24 hours, 3 days, or 7 days. You can stay offline while buyers bid.</p>
      </section>
      <section className="panel space-y-2">
        <h2>How do live auctions work?</h2>
        <p>Verified sellers can queue a pair for their live room and show it on camera. When a room is live, open it from the homepage to watch and bid on the featured pair.</p>
      </section>
      <section className="panel space-y-2">
        <h2>How do I get help after a purchase?</h2>
        <p>Open the paid order in your profile to message the seller privately or report a problem directly to Sold Kicks. We review claims for missing pairs, damage, suspected counterfeits, and pairs materially different from the listing. You can follow the decision and refund status on the order.</p>
      </section>
    {[["Is SoldKicks free?","Registration and designated early-access features are free, with no monthly membership fee. Real checkout is not enabled; the planned marketplace commission is 7%."],["Will it always be free?","Future paid services may be introduced with appropriate notice and authorization."],["Can I earn money?","Eligible sellers can earn from completed sales once real payments and payouts launch. Earnings are not guaranteed."],["Can overseas sellers join?","International sellers may express interest; actual selling depends on country eligibility, verification, shipping and customs requirements."],["Can I chat during live sales?","Live chat is included and undergoing launch testing."],["Who can review sellers?","Eligible verified purchasers only."],["Are replicas allowed?","Counterfeit goods and unauthorized replicas are prohibited."],["How do I contact support?","Email soldkicksofficial@gmail.com or call (347) 762-4704."]].map(([q,a])=><details key={q} className="panel"><summary className="cursor-pointer font-semibold">{q}</summary><p className="mt-2">{a}</p></details>)}<p><Link className="underline" href="/terms">Terms of Service</Link> · <Link className="underline" href="/privacy">Privacy Policy</Link></p></article>
  );
}
