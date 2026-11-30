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
    <footer className="shell py-4 text-sm"><Link href="/faq" className="underline">About Sold Kicks &amp; FAQ</Link> <Link href="/members" className="ml-4 underline">Members</Link><section aria-label="Customer support" className="mt-4 border-t border-zinc-800 pt-4"><h2 className="font-semibold">Contact Sold Kicks</h2><p className="mt-2">Questions about buying, selling or your account?</p><a className="underline" href="tel:+13477624704">(347) 762-4704</a><p className="mt-2"><a className="underline break-all" href="mailto:soldkicksofficial@gmail.com">soldkicksofficial@gmail.com</a></p></section><section aria-label="Social media" className="mt-4 border-t border-zinc-800 pt-4"><h2 className="font-semibold">Follow Sold Kicks</h2><div className="mt-3 flex flex-wrap gap-3"><a href="https://www.instagram.com/soldkicks/" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on Instagram" title="Instagram" className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" fillRule="evenodd"><path d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zm5 5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm6-2a1.2 1.2 0 1 0 0 2.4A1.2 1.2 0 0 0 18 5z"/></svg></a><a href="https://www.tiktok.com/@soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on TikTok" title="TikTok" className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" fillRule="evenodd"><path d="M16 2h3c0 3 2 5 5 5v4c-3 0-5-1-6-2v7a7 7 0 1 1-7-7v4a3 3 0 1 0 3 3V2z"/></svg></a><a href="https://x.com/soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on X" title="X" className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" fillRule="evenodd"><path d="M3 2h5l5 7 6-7h3l-8 9 9 11h-6l-6-8-7 8H1l9-10L3 2zm3 2 12 16h2L8 4H6z"/></svg></a><a href="https://www.youtube.com/@soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on YouTube" title="YouTube" className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" fillRule="evenodd"><path d="M22 7a3 3 0 0 0-2-2C17 4 7 4 4 5a3 3 0 0 0-2 2c-.5 3-.5 7 0 10a3 3 0 0 0 2 2c3 1 13 1 16 0a3 3 0 0 0 2-2c.5-3 .5-7 0-10zM10 8l6 4-6 4z"/></svg></a><a href="https://www.facebook.com/soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on Facebook" title="Facebook" className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" fillRule="evenodd"><path d="M14 22v-9h3l.5-4H14V7c0-1 .5-2 2-2h2V2h-3c-4 0-5 2-5 5v2H7v4h3v9z"/></svg></a></div><p className="mt-2 text-sm">@soldkicks</p></section></footer>
    <Install/>
  </body></html>;
}
