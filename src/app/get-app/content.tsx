import type {Metadata} from 'next';
import Image from 'next/image';
import HomeLink from '@/components/HomeLink';
import AppShare from '@/components/AppShare';
import {appInstallUrl,appShareTitle} from '@/lib/app-sharing';
import InstallExperience from './InstallExperience';

const description='Browse sneakers and live auctions on SoldKicks right away, or add the free app to your Home Screen. No app store download needed.';
const socialImage={url:'/app-icons/soldkicks-app-share.png',width:1200,height:630,alt:'SoldKicks: Buy, Sell & Bid on Sneakers'};
export const metadata:Metadata={
  title:'Get the SoldKicks app',description,
  alternates:{canonical:appInstallUrl},
  openGraph:{type:'website',url:appInstallUrl,siteName:'SoldKicks',title:appShareTitle,description,images:[socialImage]},
  twitter:{card:'summary_large_image',title:appShareTitle,description,images:[socialImage]},
};

export default function GetApp(){
  return <article className="mx-auto max-w-2xl space-y-5">
    <section aria-labelledby="app-welcome-title" className="panel space-y-4">
      <header className="flex flex-wrap items-center gap-3">
        <Image unoptimized src="/sold-kicks-mark.webp" alt="SoldKicks" width={108} height={54}/>
        <div>
          <h1 id="app-welcome-title">Get the SoldKicks app</h1>
          <p className="font-semibold">{appShareTitle}</p>
        </div>
      </header>
      <p>Add SoldKicks to your Home Screen for free. No app store download needed. No account or installation is needed to browse.</p>
      <InstallExperience/>
    </section>
    <section aria-label="Share the SoldKicks app" className="panel flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0 flex-1 space-y-2">
        <h2>Invite a friend</h2>
        <p className="text-sm">Share the install link or let them scan this code.</p>
        <AppShare showCopy/>
      </div>
      <Image unoptimized src="/app-icons/soldkicks-app-qr.svg" alt="QR code for soldkicks.com/get-app" width={111} height={111} className="rounded-md"/>
    </section>
    <p><HomeLink className="underline">SoldKicks home</HomeLink></p>
  </article>;
}
