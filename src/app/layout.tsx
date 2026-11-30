import type {Metadata,Viewport} from 'next';
import Link from 'next/link';
import {viewer} from '@/lib/server';
import './globals.css';
import Install from '@/components/Install';

export const metadata:Metadata={title:{default:'Sold Kicks | Sneaker Marketplace',template:'%s | Sold Kicks'},description:'Shop sneakers, bid on pairs, and watch sellers go live.',manifest:'/manifest.json',appleWebApp:{capable:true,title:'Sold Kicks'},icons:{apple:'/icon-192.png'}};
export const viewport:Viewport={width:'device-width',initialScale:1,themeColor:'#09090b'};

export default async function Layout({children}:{children:React.ReactNode}) {
  const user=await viewer();
  return <html lang="en"><body>
    <header className="sticky top-0 z-20 border-b border-zinc-800 bg-zinc-950/95">
      <nav aria-label="Main navigation" className="shell flex flex-wrap items-center gap-x-5 gap-y-2 py-3">
        <Link href="/" className="mr-auto"><img src="/sold-kicks-mark.webp" width="108" height="54" alt="Sold Kicks home" /></Link>
        <Link href="/#live-rooms">Live Rooms</Link><Link href="/#sneaker-feed">Sneaker Feed</Link><Link href="/releases">Upcoming Releases</Link>
        <Link className="button" href="/sell/post">+ Post Sneakers</Link><Link className="button primary" href="/sell/studio">Go Live</Link>
        <Link href={user?'/profile':'/login'}>{user?'Profile':'Log In'}</Link>
      </nav>
    </header>
    <main className="shell py-8">{children}</main>
    <footer className="shell py-4 text-sm"><Link href="/faq" className="underline">About Sold Kicks &amp; FAQ</Link> <Link href="/members" className="ml-4 underline">Members</Link><section aria-label="Customer support" className="mt-4 border-t border-zinc-800 pt-4"><h2 className="font-semibold">Contact Sold Kicks</h2><p className="mt-2">Questions about buying, selling or your account?</p><a className="underline" href="tel:+13477624704">(347) 762-4704</a><p className="mt-2"><a className="underline break-all" href="mailto:soldkicksofficial@gmail.com">soldkicksofficial@gmail.com</a></p></section></footer>
    <Install/>
  </body></html>;
}
