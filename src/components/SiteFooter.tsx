import Link from 'next/link';
import Image from 'next/image';
import Install from './Install';
import footerStyles from '../app/FooterShareRow.module.css';
import styles from './SiteNavigation.module.css';

type FooterLink={label:string;href:string;info?:true;install?:true};
type FooterGroup={title:string;links:FooterLink[]};

export default function SiteFooter({modelLibrary}:{modelLibrary:boolean}){
  const groups:FooterGroup[]=[
    {title:'Marketplace',links:[
      {label:'All Sneakers',href:'/marketplace?tab=sneakers'},{label:'Official Drops',href:'/marketplace?shop=official'},
      {label:'Live Rooms',href:'/live-rooms'},{label:'Auctions',href:'/auctions'},{label:'Members',href:'/members'}]},
    {title:'Sell on SoldKicks',links:[
      {label:'List a Sneaker',href:'/sell/post'},{label:'Seller Dashboard',href:'/sell'},
      {label:'Seller Guide',href:'/seller-guide',info:true},{label:'Seller Agreement',href:'/seller-agreement',info:true}]},
    {title:'Discover',links:[
      {label:'Release Calendar',href:'/releases'},{label:'Sneaker News',href:'/#drop-news'},
      {label:'SmartScan™',href:'/scan'},...(modelLibrary?[{label:'Footwear Library™',href:'/footwear-library'}]:[]),
      {label:'Get App',href:'/get-app',info:true,install:true}]},
    {title:'Support & Legal',links:[
      {label:'FAQ',href:'/faq',info:true},{label:'About',href:'/about',info:true},{label:'Policies',href:'/policies',info:true},
      {label:'Terms',href:'/terms',info:true},{label:'Privacy',href:'/privacy',info:true}]},
  ];
  return <footer className={`shell py-4 text-sm ${styles.footer}`}>
    <div className={`mt-4 flex flex-wrap items-end justify-between gap-4 border-t border-zinc-800 pt-4 ${footerStyles.row}`}><section aria-label="Customer support" className="min-w-0"><h2 className="font-semibold"><Link href="/contact" aria-haspopup="dialog" className="underline underline-offset-2">Contact SoldKicks</Link></h2><p className="mt-2">Questions about buying, selling or your account?</p><a className="underline" href="tel:+13477624704">(347) 762-4704</a><p className="mt-2"><a className="underline break-all" href="mailto:support@soldkicks.com">support@soldkicks.com</a></p></section><Install/><section aria-label="Social media" className="mt-4 ml-auto w-fit text-right"><h2 className="flex items-center justify-end gap-2 text-xs font-semibold">Follow <Image unoptimized src="/sold-kicks-mark.webp" width="64" height="32" alt="SoldKicks" className="object-contain"/></h2><div className="mt-1 flex flex-wrap justify-end gap-1"><a href="https://www.instagram.com/soldkicks/" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on Instagram" title="Instagram" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" fillRule="evenodd"><path d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zm5 5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm6-2a1.2 1.2 0 1 0 0 2.4A1.2 1.2 0 0 0 18 5z"/></svg></a><a href="https://www.tiktok.com/@soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on TikTok" title="TikTok" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" fillRule="evenodd"><path d="M16 2h3c0 3 2 5 5 5v4c-3 0-5-1-6-2v7a7 7 0 1 1-7-7v4a3 3 0 1 0 3 3V2z"/></svg></a><a href="https://x.com/soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on X" title="X" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" fillRule="evenodd"><path d="M3 2h5l5 7 6-7h3l-8 9 9 11h-6l-6-8-7 8H1l9-10L3 2zm3 2 12 16h2L8 4H6z"/></svg></a><a href="https://www.youtube.com/@soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on YouTube" title="YouTube" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" fillRule="evenodd"><path d="M22 7a3 3 0 0 0-2-2C17 4 7 4 4 5a3 3 0 0 0-2 2c-.5 3-.5 7 0 10a3 3 0 0 0 2 2c3 1 13 1 16 0a3 3 0 0 0 2-2c.5-3 .5-7 0-10zM10 8l6 4-6 4z"/></svg></a><a href="https://www.facebook.com/soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on Facebook" title="Facebook" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" fillRule="evenodd"><path d="M14 22v-9h3l.5-4H14V7c0-1 .5-2 2-2h2V2h-3c-4 0-5 2-5 5v2H7v4h3v9z"/></svg></a></div><p className="mt-1 text-xs">@soldkicks</p></section></div>
    <nav className={`${styles.footerNav} mt-4`} aria-label="Marketplace, selling, discovery, help and policies">
      {groups.map(group=><section key={group.title}>
        <h2>{group.title}</h2>
        <ul>{group.links.map(item=><li key={item.href}><Link href={item.href} aria-haspopup={item.info?'dialog':undefined}
          data-install-app={item.install||undefined} prefetch={false}>{item.label}</Link></li>)}</ul>
      </section>)}
    </nav>
  </footer>;
}
