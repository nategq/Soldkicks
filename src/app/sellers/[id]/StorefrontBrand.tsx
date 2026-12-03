import Image from 'next/image';
import type {ReactNode} from 'react';
import {storefrontAccents,storefrontLogo,type StorefrontSettings} from '@/lib/storefront';

export default function StorefrontBrand({shop,username,banner,preview=false,children}:{
  shop:StorefrontSettings;username:string;banner:string|null;preview?:boolean;children?:ReactNode;
}){
  const Title=preview?'p':'h1';
  const accent=storefrontAccents[shop.store_accent??'blue'];
  return <header className="panel min-w-0 space-y-2 overflow-hidden">
    <div className="relative flex min-h-32 items-center justify-center overflow-hidden rounded-xl border-b-4 border-[#F58426] p-5"
      style={{backgroundColor:accent.background}}>
      {banner
        ?<Image src={banner} alt="" fill unoptimized sizes="(max-width: 767px) 100vw, 60vw" className="object-cover"/>
        :<Image src={storefrontLogo} alt="SoldKicks" width={300} height={150} className="h-auto max-h-36 w-auto object-contain"/>}
      {banner&&<Image src={storefrontLogo} alt="SoldKicks" width={95} height={48}
        className="absolute bottom-2 left-2 h-auto rounded bg-zinc-950/85 p-1"/>}
    </div>
    <Title className="wrap-break-word">{shop.store_name||'@'+username}</Title>
    {shop.store_name&&<p className="muted wrap-break-word">@{username}</p>}
    {shop.store_tagline&&<p className="wrap-break-word">{shop.store_tagline}</p>}
    {children}
    {shop.bio&&<p className="wrap-break-word whitespace-pre-wrap">{shop.bio}</p>}
  </header>;
}
