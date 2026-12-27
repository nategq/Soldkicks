import type {Metadata} from 'next';
import Link from 'next/link';

export const metadata:Metadata={title:'Page Not Found',robots:{index:false,follow:true}};

export default function NotFound() {
  return <article className="mx-auto max-w-2xl space-y-5">
    <h1>Page not found</h1>
    <p className="panel leading-relaxed">That page does not exist or may have moved. Browse the marketplace, check upcoming releases, or head back home.</p>
    <nav className="flex flex-wrap gap-4" aria-label="Popular pages">
      <Link className="underline" href="/">SoldKicks home</Link>
      <Link className="underline" href="/marketplace">Marketplace</Link>
      <Link className="underline" href="/releases">Release calendar</Link>
      <Link className="underline" href="/live-rooms">Live rooms</Link>
    </nav>
  </article>;
}
