import Image from 'next/image';
import type {CSSProperties,ReactNode} from 'react';
import {storefrontAccents,storefrontLogo,type StorefrontLivePosition,type StorefrontSettings} from '@/lib/storefront';
import {sellerCatalogId} from '@/lib/seller-catalog-navigation';
import styles from './StorefrontHome.module.css';

export default function StorefrontBrand({shop,username,banner,preview=false,hideHandle=false,children}:{
  shop:StorefrontSettings;username:string;banner:string|null;preview?:boolean;hideHandle?:boolean;children?:ReactNode;
}){
  const Title=preview?'p':'h1';
  const accent=storefrontAccents[shop.store_accent??'blue']??storefrontAccents.blue;
  return <header className={styles.hero} style={{'--shop-accent':accent.background,'--shop-logo':`url('${storefrontLogo}')`} as CSSProperties}>
    <div className={styles.art} aria-hidden="true">
      {banner&&<Image src={banner} alt="" fill unoptimized sizes="100vw" className={styles.banner}/>}
    </div>
    <div className={styles.heroBody}>
      <p className="mb-3 text-xs font-bold uppercase tracking-widest text-[#ffae6c]">Seller storefront</p>
      <Title className={styles.title}>{shop.store_name||'@'+username}</Title>
      {shop.store_name&&!hideHandle&&<p className="mt-2 break-words text-sm text-sky-200">@{username}</p>}
      {shop.store_tagline&&<p className="mt-3 max-w-xl wrap-break-word text-zinc-100">{shop.store_tagline}</p>}
      {shop.bio&&<p className="mt-2 max-w-xl wrap-break-word whitespace-pre-wrap text-zinc-200">{shop.bio}</p>}
      {!preview&&<div className="mt-4 flex flex-wrap items-center gap-3">
        <a className="button primary min-h-11" href={'#'+sellerCatalogId}>Shop sneakers</a>
        {children}
      </div>}
    </div>
  </header>;
}

export function StorefrontHomeGrid({children,live,position='top-right'}:{
  children:ReactNode;live?:ReactNode;position?:StorefrontLivePosition;
}){
  return <div className={styles.homeGrid} data-storefront-home="" data-position={position}>
    <div className="min-w-0">{children}</div>
    {live}
  </div>;
}
