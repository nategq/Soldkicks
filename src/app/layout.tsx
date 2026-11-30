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
        <Link href="/" className="mr-auto text-2xl font-black italic tracking-tighter">SOLD<span className="text-red-500">KICKS</span></Link>
        <Link href="/#live-rooms">Live Rooms</Link><Link href="/#sneaker-feed">Sneaker Feed</Link><Link href="/releases">Upcoming Releases</Link>
        <Link className="button" href="/sell/post">+ Post Sneakers</Link><Link className="button primary" href="/sell/studio">Go Live</Link>
        <Link href={user?'/profile':'/login'}>{user?'Profile':'Log In'}</Link>
      </nav>
    </header>
    <main className="shell py-8">{children}</main><Install/>
  </body></html>;
}
