'use client';

import Image from 'next/image';
import Link from 'next/link';
import {useId,useRef,useState,useEffect,type ReactNode} from 'react';
import HomeLink from './HomeLink';
import SignOut from './SignOut';
import PrivateAccountMenuIdentity from './PrivateAccountMenuIdentity';
import styles from './SiteNavigation.module.css';
import {sellerNavigationPath,sellerSetupPath} from '@/lib/seller-entry.mjs';

type Destination={label:string;href:string;install?:true;info?:true};
type Group='shop'|'live'|'sell'|'news'|'bids'|'notifications'|'profile';
type IconKey=Group|'scan'|'search';
const groups={
  shop:{label:'Shop',items:[
    {label:'All Sneakers',href:'/marketplace?tab=sneakers'},{label:'Official Drops',href:'/marketplace?shop=official'},
    {label:'Buy Now',href:'/marketplace?tab=sneakers&type=buy_now'},{label:'Live Auctions',href:'/auctions'},
    {label:'Shopping Bag',href:'/cart'},{label:'Footwear Library™',href:'/library'}]},
  live:{label:'Live',items:[
    {label:'Live Selling Streams',href:'/live-rooms'},{label:'Upcoming Shows',href:'/#upcoming-shows'},{label:'Active Bidding Rooms',href:'/marketplace?tab=live'},
    {label:'All Auctions',href:'/auctions'}]},
  sell:{label:'Sell',items:[
    {label:'List a Sneaker',href:'/sell/post'},{label:'Seller Dashboard',href:'/sell'},
    {label:'Go Live',href:'/sell/studio'},{label:'Stripe Seller Setup',href:sellerSetupPath},
    {label:'AI Agents & Code Bots',href:'/seller-tools'},{label:'Seller Guide',href:'/seller-guide',info:true}]},
  news:{label:'News & Releases',items:[
    {label:'Release Calendar',href:'/releases'},{label:'Sneaker News Feed',href:'/#drop-news'},
    {label:'DropWatch™',href:'/#dropwatch'}]},
  bids:{label:'Purchases & Bids',items:[
    {label:'Buy Now',href:'/marketplace?tab=sneakers&type=buy_now'},{label:'My Purchases & Bids',href:'/profile?view=purchases'},
    {label:'Saved Items',href:'/profile?view=saved'}]},
  notifications:{label:'Notifications',items:[
    {label:'Account Notices',href:'/profile?view=notices'},{label:'My Drop Alerts',href:'/releases/alerts'},{label:'Live Show Alerts',href:'/live-shows/alerts'}]},
  profile:{label:'Profile',items:[]},
} satisfies Record<Group,{label:string;items:Destination[]}>;

const paths:Record<IconKey,ReactNode>={
  shop:<><path d="M5 9h14l1 12H4L5 9Z"/><path d="M9 9V6a3 3 0 0 1 6 0v3"/></>,
  live:<><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3V9Z"/></>,
  scan:<><path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3M7 12h10"/></>,
  sell:<><path d="M3 12 12 3h7l2 2v7l-9 9-9-9Z"/><path d="M16 8h.01M8 12h6m-3-3v6"/></>,
  news:<><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M7 2v4m10-4v4M3 9h18m-14 4h4m2 0h4m-10 4h4"/></>,
  search:<><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/></>,
  bids:<><path d="M2 4h3l3 11h10l3-8H6"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></>,
  notifications:<><path d="M18 8a6 6 0 0 0-12 0c0 6-2 7-3 8h18c-1-1-3-2-3-8m-8 12h4"/></>,
  profile:<><circle cx="12" cy="8" r="3.5"/><path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2"/></>,
};

function NavigationIcon({kind}:{kind:IconKey}){
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[kind]}</svg>;
}

export default function SiteNavigation({signedIn,community,modelLibrary}:{signedIn:boolean;community:boolean;modelLibrary:boolean}){
  const prefix=useId();
  const navigation=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const [open,setOpen]=useState<Group|null>(null);
  const sellDestination=sellerNavigationPath(signedIn);

  useEffect(()=>{
    if(!open)return;
    function outside(event:PointerEvent){
      if(event.target instanceof Node&&!navigation.current?.contains(event.target))setOpen(null);
    }
    function closeOnEscape(event:KeyboardEvent){
      if(event.key!=='Escape'||event.defaultPrevented||document.querySelector('dialog[open]'))return;
      event.preventDefault();
      setOpen(null);
      trigger.current?.focus();
    }
    function closeOnHistory(){setOpen(null);}
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',closeOnEscape);
    window.addEventListener('popstate',closeOnHistory);
    return ()=>{
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('keydown',closeOnEscape);
      window.removeEventListener('popstate',closeOnHistory);
    };
  },[open]);

  const profile:Destination[]=signedIn?[
    {label:'Buyer Dashboard',href:'/profile'},...(community?[{label:'Community Chat',href:'/community'}]:[]),
    {label:'SoldKicks Mail',href:'/profile/mail'},{label:'Profile & Settings',href:'/profile?view=settings'},
  ]:[{label:'Log In / Sign Up',href:'/login'}];
  profile.push({label:'How It Works / FAQ',href:'/faq',info:true},{label:'Get App',href:'/get-app',install:true,info:true});

  function renderGroup(key:Group,utility=false){
    const group=groups[key];
    const id=prefix+key;
    const items:readonly Destination[]=key==='profile'?profile:key==='shop'&&!modelLibrary
        ?group.items.map(item=>item.href==='/library'?{label:'Browse by Brand',href:'/#browse-by-brand'}:item)
        :key==='live'&&signedIn&&community?[...group.items,{label:'Community Chat',href:'/community'}]:group.items;
    return <div className={styles.menuCell} data-utility={utility||undefined}>
      <button type="button" id={id+'-button'} className={utility?styles.utilityButton:styles.navButton}
        aria-label={group.label} title={utility?group.label:undefined} aria-expanded={open===key} aria-controls={id}
        onClick={event=>{trigger.current=event.currentTarget;setOpen(current=>current===key?null:key);}}>
        <NavigationIcon kind={key}/>
        {!utility&&<span className={styles.navText}>{key==='news'?<><span className={styles.newsFull}>News &amp; Releases</span><span className={styles.newsShort}>News</span></>:group.label}</span>}
      </button>
      {open===key&&<div id={id} className={styles.flyout} role="region" aria-labelledby={id+'-button'}>
        <p className={styles.menuTitle}>{group.label}</p>
        {key==='profile'&&signedIn&&<PrivateAccountMenuIdentity/>}
        <ul>{items.map(item=><li key={item.href}>{!signedIn&&item.href===sellerSetupPath
          ?<a href={item.href} className={styles.item}>{item.label}</a>
          :<Link href={item.href} className={styles.item} aria-haspopup={item.info?'dialog':undefined}
          data-install-app={item.install||undefined} prefetch={false} onNavigate={()=>setOpen(null)}>{item.label}</Link>}</li>)}</ul>
        {key==='profile'&&signedIn&&<div className={styles.accountActions}><SignOut switchAccount/><SignOut/></div>}
      </div>}
    </div>;
  }

  return <div className={`shell ${styles.navigation}`} ref={navigation}>
    <HomeLink className={styles.brand}><Image unoptimized src="/sold-kicks-mark.webp" width="108" height="54" alt="SoldKicks home"/></HomeLink>
    <nav className={styles.destinations} aria-label="Primary navigation">
      {renderGroup('shop')}{renderGroup('live')}
      <Link href="/scan" prefetch={false} className={styles.navButton} aria-label="SmartScan™" onNavigate={()=>setOpen(null)}>
        <NavigationIcon kind="scan"/><span className={styles.navText}>SmartScan™</span>
      </Link>
      <div className={styles.desktopSell}>{renderGroup('sell')}</div>
      <Link href={sellDestination} className={`${styles.navButton} ${styles.mobileSell}`} prefetch={false}
        aria-label="Sell" onNavigate={()=>setOpen(null)}>
        <NavigationIcon kind="sell"/><span className={styles.navText}>Sell</span>
      </Link>
      {renderGroup('news')}
    </nav>
    <nav className={styles.utilities} aria-label="Account and search">
      <Link href="/marketplace?tab=sneakers" prefetch={false} className={styles.utilityButton} title="Search" aria-label="Search" onNavigate={()=>setOpen(null)}><NavigationIcon kind="search"/></Link>
      {renderGroup('bids',true)}{renderGroup('notifications',true)}{renderGroup('profile',true)}
    </nav>
  </div>;
}
