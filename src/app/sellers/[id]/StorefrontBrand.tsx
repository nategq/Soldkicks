import Image from 'next/image';
import type {CSSProperties,ReactNode} from 'react';
import {storefrontAccents,storefrontLogo,type StorefrontLivePosition,type StorefrontSettings} from '@/lib/storefront';
import {boutiqueColor,publicSocialLinks,type BoutiqueSettings} from '@/lib/storefront-boutique';
import {sellerCatalogId} from '@/lib/seller-catalog-navigation';
import styles from './StorefrontHome.module.css';

export default function StorefrontBrand({shop,username,banner,avatar,preview=false,hideHandle=false,children}:{
  shop:StorefrontSettings&BoutiqueSettings;username:string;banner:string|null;avatar?:string|null;preview?:boolean;hideHandle?:boolean;children?:ReactNode;
}){
  const Title=preview?'p':'h1';
  const accent=storefrontAccents[shop.store_accent??'blue']??storefrontAccents.blue;
  const customAccent=boutiqueColor(shop.store_custom_accent);
  const socials=publicSocialLinks(shop.store_social_links);
  return <header className={styles.hero} style={{'--shop-accent':customAccent??accent.background,'--shop-logo':`url('${storefrontLogo}')`} as CSSProperties}>
    <div className={styles.art} aria-hidden="true">
      {banner&&<Image src={banner} alt="" fill unoptimized sizes="100vw" className={styles.banner}/>}
    </div>
    <div className={styles.heroBody} data-boutique-preview={!hideHandle&&(customAccent||banner||avatar)?true:undefined}>
      <p className="mb-3 text-xs font-bold uppercase tracking-widest text-[#ffae6c]">Seller storefront</p>
      {avatar&&<Image src={avatar} width={96} height={96} unoptimized alt="" className={styles.avatar+' mb-3'}/>}
      <Title className={styles.title}>{shop.store_name||'@'+username}</Title>
      {shop.store_name&&!hideHandle&&<p className="mt-2 break-words text-sm text-sky-200">@{username}</p>}
      {shop.store_tagline&&<p className="mt-3 max-w-xl wrap-break-word text-zinc-100">{shop.store_tagline}</p>}
      {shop.bio&&<p className="mt-2 max-w-xl wrap-break-word whitespace-pre-wrap text-zinc-200">{shop.bio}</p>}
      {socials.length>0&&<ul aria-label="Shop social profiles" className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
        {socials.map(({network,href})=><li key={network}><a href={href} target="_blank" rel="noopener noreferrer nofollow ugc"
          className="inline-flex min-h-11 items-center text-sm text-sky-100 underline">{network} <span aria-hidden="true" className="ml-1">↗</span></a></li>)}
      </ul>}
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
