import DropWatchLocalStores from "@/components/DropWatchLocalStores";
import { releaseRetailLinks, type RetailRelease } from "@/lib/dropwatch-retail-links";

export default function ReleaseWhereToBuy({ drop }: { drop: RetailRelease }) {
  return (
    <div id="where-to-buy" className="scroll-mt-32 space-y-6">
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Buy online</h2>
        <p className="text-sm opacity-80">Check official launches and retailer searches. Availability and prices vary.</p>
        <ul className="flex flex-wrap gap-2">
          {releaseRetailLinks(drop).map(({ label, href }) => (
            <li key={href}>
              <a href={href} target="_blank" rel="noopener noreferrer"
                className="block rounded-lg border border-white/20 px-3 py-2 text-sm underline underline-offset-2">{label}</a>
            </li>
          ))}
        </ul>
      </section>
      <DropWatchLocalStores />
    </div>
  );
}
