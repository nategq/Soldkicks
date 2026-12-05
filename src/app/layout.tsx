import type {Metadata,Viewport} from 'next';
import Link from 'next/link';
import Image from 'next/image';
import {db,viewer} from '@/lib/server';
import {Suspense} from 'react';
import './globals.css';
import SignOut from '@/components/SignOut';
import BroadcastProvider from '@/components/BroadcastContext';
import Install from '@/components/Install';
import footerStyles from './FooterShareRow.module.css';
import {AdminModerationProvider} from '@/components/AdminListingModeration';
import {CheckoutAvailabilityProvider} from '@/components/CheckoutAvailability';
import {storefrontSettlementEnabled} from '@/lib/storefront-preview-policy';
import {listingVariantBrowsingEnabled} from '@/lib/listing-variant-rollout';
import {isolatedOfficialVariantQa,isOfficialVariantQaBuyer} from '@/lib/official-variant-qa-environment';
import {headers} from 'next/headers';
import {checkoutRoute} from '@/lib/official-checkout-policy';
import SiteBack from '@/components/SiteBack';
import HomeLink from '@/components/HomeLink';
import SiteInfoPanels from '@/components/SiteInfoPanels';

export const metadata:Metadata={verification:{google:'-mDLIIQwhv46fxBLFwietT-lyTT--pGXf-yTMkE0KuY'},title:{default:'SoldKicks | Sneaker Marketplace',template:'%s | SoldKicks'},metadataBase:new URL('https://soldkicks.com'),applicationName:'SoldKicks',description:'Shop and sell sneakers, watch live auctions, and track upcoming sneaker releases with DropWatch™ on SoldKicks.',openGraph:{type:'website',siteName:'SoldKicks',title:'SoldKicks | Buy, Sell & Bid on Sneakers',description:'Explore sneaker listings, auctions and live seller rooms on SoldKicks.',images:[{url:'https://soldkicks.com/sold-kicks-mark.webp?v=2',alt:'SoldKicks'}]},twitter:{card:'summary',title:'SoldKicks | Sneaker Marketplace',description:'Explore sneaker listings, auctions and live seller rooms.',images:['https://soldkicks.com/sold-kicks-mark.webp?v=2']},manifest:'/manifest.json',appleWebApp:{capable:true,title:'SoldKicks'},icons:{icon:{url:'/sold-kicks-mark.webp?v=2',type:'image/webp'},apple:{url:'/app-icons/soldkicks-apple-180.png',type:'image/png',sizes:'180x180'}}};
export const viewport:Viewport={width:'device-width',initialScale:1,viewportFit:'cover',themeColor:'#006BB6'};

async function BrowseSellerMenu(){
  const {data,error}=await (await db()).rpc('my_marketplace_profile').maybeSingle<{seller_verified:boolean}>();
  if(error||data?.seller_verified!==true)return null;
  return <details className="browse-seller-menu min-w-0 self-start">
    <summary className="button cursor-pointer select-none">Seller menu <span aria-hidden="true">▾</span></summary>
    <Link className="mt-1 block min-h-11 rounded-lg border border-[#006BB6] bg-zinc-950 px-3 py-2 text-base font-semibold hover:border-[#F58426]" href="/sell/studio" prefetch={false}>Go Live</Link>
  </details>;
}

export default async function Layout({children}:{children:React.ReactNode}) {
  const user=await viewer();
  const allowed=process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const isAdmin=Boolean(allowed && user?.email_confirmed_at && user.email?.toLowerCase()===allowed);
  const canBuy=(is_official:boolean)=>['configured','official-live'].includes(
    checkoutRoute(process.env,{is_official,listing_type:'buy_now'}),
  );
  const variants=listingVariantBrowsingEnabled();
  const variantTestCheckout=variants&&Boolean(user?.email_confirmed_at&&isOfficialVariantQaBuyer(user.email)&&
    isolatedOfficialVariantQa(process.env,'https://'+(await headers()).get('host')));
  return <html lang="en"><body><CheckoutAvailabilityProvider value={{variants,variantTestCheckout,official:canBuy(true),independent:canBuy(false),storefrontSettlement:storefrontSettlementEnabled(process.env)}}><BroadcastProvider><AdminModerationProvider value={isAdmin}>
    <SiteBack/>
    <header className="site-header z-20 border-b border-zinc-800 bg-zinc-950 md:sticky md:top-0">
      <nav aria-label="Main navigation" className="shell main-navigation">
        <HomeLink className="nav-brand !col-span-1"><Image unoptimized src="/sold-kicks-mark.webp" width="108" height="54" alt="SoldKicks home" /></HomeLink>
        <div className="col-span-2 flex min-w-0 flex-col items-end gap-2 md:col-auto"><Link href="/faq" aria-haspopup="dialog" className="inline-flex items-center justify-end gap-1.5 text-right text-xs font-semibold underline underline-offset-2 sm:text-sm"><span aria-hidden="true" className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-[#F58426] text-[#F58426]">?</span>How It Works / FAQ</Link><div className="flex flex-wrap items-center justify-end gap-1.5"><Link href="/get-app" data-install-app aria-haspopup="dialog" className="inline-flex min-h-9 shrink-0 items-center rounded-md border border-[#006BB6] px-2.5 text-xs font-semibold hover:border-[#F58426]">Get App</Link>{!user&&<Link className="button primary" href="/login">Log In / Sign Up</Link>}</div></div>
        <HomeLink>Home</HomeLink><Link href="/live-rooms">Live Rooms</Link><Link href="/marketplace">Marketplace</Link>
      </nav>
      <div className="seller-and-auction-rail mx-1 rounded-2xl border border-[#006BB6] bg-[linear-gradient(112deg,#081c31,#103e64_70%,#006BB6)] relative isolate overflow-hidden before:pointer-events-none before:absolute before:inset-y-0 before:right-0 before:w-[35%] before:-z-10 before:bg-[repeating-linear-gradient(120deg,transparent_0_13px,#f5842626_14px_16px)] before:[mask-image:linear-gradient(to_right,transparent,black)]">
      <nav aria-label="Seller and auction navigation" className="shell main-navigation">
        <Link href="/auctions">Auctions</Link><Link href="/releases">Upcoming Releases</Link>
        <Link className="button" href="/sell/post">+ Post Sneakers</Link><Link className="button primary browse-direct-go-live" href="/sell/studio">Go Live</Link>
        {user&&<Suspense fallback={null}><BrowseSellerMenu/></Suspense>}
        {user&&<Link href="/profile">Profile</Link>}
      </nav>
      {user&&<div className="shell flex flex-wrap items-center justify-end gap-2 py-2"><SignOut switchAccount/><SignOut/></div>}
      {isAdmin && <div className="shell flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 py-2 text-sm"><span className="rounded-md border border-amber-500/60 px-2 py-1 font-semibold text-amber-300">Admin Mode</span><Link href="/admin" className="underline text-amber-300">Admin Panel</Link></div>}
      </div>
    </header>
    <main className="shell py-8">{children}</main>
    <footer className="shell py-4 text-sm"><Link href="/members" className="underline">Members</Link><div className={`mt-4 flex flex-wrap items-end justify-between gap-4 border-t border-zinc-800 pt-4 ${footerStyles.row}`}><section aria-label="Customer support" className="min-w-0"><h2 className="font-semibold"><Link href="/contact" aria-haspopup="dialog" className="underline underline-offset-2">Contact SoldKicks</Link></h2><p className="mt-2">Questions about buying, selling or your account?</p><a className="underline" href="tel:+13477624704">(347) 762-4704</a><p className="mt-2"><a className="underline break-all" href="mailto:support@soldkicks.com">support@soldkicks.com</a></p></section><Install/><section aria-label="Social media" className="mt-4 ml-auto w-fit text-right"><h2 className="flex items-center justify-end gap-2 text-xs font-semibold">Follow <Image unoptimized src="/sold-kicks-mark.webp" width="64" height="32" alt="SoldKicks" className="object-contain"/></h2><div className="mt-1 flex flex-wrap justify-end gap-1"><a href="https://www.instagram.com/soldkicks/" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on Instagram" title="Instagram" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" fillRule="evenodd"><path d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zm5 5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm6-2a1.2 1.2 0 1 0 0 2.4A1.2 1.2 0 0 0 18 5z"/></svg></a><a href="https://www.tiktok.com/@soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on TikTok" title="TikTok" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" fillRule="evenodd"><path d="M16 2h3c0 3 2 5 5 5v4c-3 0-5-1-6-2v7a7 7 0 1 1-7-7v4a3 3 0 1 0 3 3V2z"/></svg></a><a href="https://x.com/soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on X" title="X" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" fillRule="evenodd"><path d="M3 2h5l5 7 6-7h3l-8 9 9 11h-6l-6-8-7 8H1l9-10L3 2zm3 2 12 16h2L8 4H6z"/></svg></a><a href="https://www.youtube.com/@soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on YouTube" title="YouTube" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" fillRule="evenodd"><path d="M22 7a3 3 0 0 0-2-2C17 4 7 4 4 5a3 3 0 0 0-2 2c-.5 3-.5 7 0 10a3 3 0 0 0 2 2c3 1 13 1 16 0a3 3 0 0 0 2-2c.5-3 .5-7 0-10zM10 8l6 4-6 4z"/></svg></a><a href="https://www.facebook.com/soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on Facebook" title="Facebook" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" fillRule="evenodd"><path d="M14 22v-9h3l.5-4H14V7c0-1 .5-2 2-2h2V2h-3c-4 0-5 2-5 5v2H7v4h3v9z"/></svg></a></div><p className="mt-1 text-xs">@soldkicks</p></section></div><nav aria-label="Help and policies" className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-zinc-800 pt-4 text-xs"><Link href="/faq" aria-haspopup="dialog" className="underline">FAQ</Link><span aria-hidden="true">·</span><Link href="/about" className="underline">About</Link><span aria-hidden="true">·</span><Link href="/seller-guide" aria-haspopup="dialog" className="underline">Seller Guide</Link><span aria-hidden="true">·</span><Link href="/policies" aria-haspopup="dialog" className="underline">Policies</Link><span aria-hidden="true">·</span><Link href="/get-app" data-install-app aria-haspopup="dialog" className="underline">Get App</Link><span aria-hidden="true">·</span><Link href="/terms" className="underline">Terms</Link><span aria-hidden="true">·</span><Link href="/privacy" className="underline">Privacy</Link></nav></footer>
    <SiteInfoPanels/>
  </AdminModerationProvider></BroadcastProvider></CheckoutAvailabilityProvider></body></html>;
}
