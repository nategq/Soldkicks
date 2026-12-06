import type {Metadata,Viewport} from 'next';
import Link from 'next/link';
import {viewer} from '@/lib/server';
import './globals.css';
import BroadcastProvider from '@/components/BroadcastContext';
import {AdminModerationProvider} from '@/components/AdminListingModeration';
import {CheckoutAvailabilityProvider} from '@/components/CheckoutAvailability';
import {storefrontSettlementEnabled} from '@/lib/storefront-preview-policy';
import {listingVariantBrowsingEnabled} from '@/lib/listing-variant-rollout';
import {isolatedOfficialVariantQa,isOfficialVariantQaBuyer} from '@/lib/official-variant-qa-environment';
import {headers} from 'next/headers';
import {checkoutRoute} from '@/lib/official-checkout-policy';
import SiteBack from '@/components/SiteBack';
import SiteInfoPanels from '@/components/SiteInfoPanels';
import SiteNavigation from '@/components/SiteNavigation';
import SiteFooter from '@/components/SiteFooter';
import {communityEnabled} from '@/lib/community-environment';
import {footwearLibraryEnabled} from '@/lib/footwear-library-rollout';

export const metadata:Metadata={verification:{google:'-mDLIIQwhv46fxBLFwietT-lyTT--pGXf-yTMkE0KuY'},title:{default:'SoldKicks | Sneaker Marketplace',template:'%s | SoldKicks'},metadataBase:new URL('https://soldkicks.com'),applicationName:'SoldKicks',description:'Shop and sell sneakers, watch live auctions, and track upcoming sneaker releases with DropWatch™ on SoldKicks.',openGraph:{type:'website',siteName:'SoldKicks',title:'SoldKicks | Buy, Sell & Bid on Sneakers',description:'Explore sneaker listings, auctions and live seller rooms on SoldKicks.',images:[{url:'https://soldkicks.com/sold-kicks-mark.webp?v=2',alt:'SoldKicks'}]},twitter:{card:'summary',title:'SoldKicks | Sneaker Marketplace',description:'Explore sneaker listings, auctions and live seller rooms.',images:['https://soldkicks.com/sold-kicks-mark.webp?v=2']},manifest:'/manifest.json',appleWebApp:{capable:true,title:'SoldKicks'},icons:{icon:{url:'/sold-kicks-mark.webp?v=2',type:'image/webp'},apple:{url:'/app-icons/soldkicks-apple-180.png',type:'image/png',sizes:'180x180'}}};
export const viewport:Viewport={width:'device-width',initialScale:1,viewportFit:'cover',themeColor:'#006BB6'};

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
      <SiteNavigation signedIn={Boolean(user)} community={communityEnabled()} modelLibrary={footwearLibraryEnabled()}/>
      {isAdmin && <div className="shell flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 py-2 text-sm"><span className="rounded-md border border-amber-500/60 px-2 py-1 font-semibold text-amber-300">Admin Mode</span><Link href="/admin" className="underline text-amber-300">Admin Panel</Link></div>}
    </header>
    <main className="shell py-8">{children}</main>
    <SiteFooter modelLibrary={footwearLibraryEnabled()}/>
    <SiteInfoPanels/>
  </AdminModerationProvider></BroadcastProvider></CheckoutAvailabilityProvider></body></html>;
}
