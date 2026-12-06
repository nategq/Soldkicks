export const boutiqueLayouts=['featured','standard','live'] as const;
export type BoutiqueLayout=(typeof boutiqueLayouts)[number];
export const boutiqueLayoutLabels={featured:'Featured Grails Banner',standard:'Standard Grid',live:'Live Auctions Spotlight'} as const;
export const storefrontSocialHosts={
  Instagram:['instagram.com','www.instagram.com'],
  TikTok:['tiktok.com','www.tiktok.com'],
  YouTube:['youtube.com','www.youtube.com'],
  X:['x.com','www.x.com','twitter.com','www.twitter.com'],
  Facebook:['facebook.com','www.facebook.com'],
} as const;
export type StorefrontSocial=keyof typeof storefrontSocialHosts;
export type BoutiqueSettings={
  store_avatar_path?:string|null;
  store_wallpaper_path?:string|null;
  store_background_color?:string|null;
  store_custom_accent?:string|null;
  store_boutique_layout?:BoutiqueLayout|null;
  store_social_links?:Partial<Record<StorefrontSocial,string>>|null;
};

export function boutiqueColor(color:unknown):string|null {
  return typeof color==='string'&&/^#[a-f0-9]{6}$/i.test(color)?color.toLowerCase():null;
}
export function boutiqueLayout(value:unknown):BoutiqueLayout|null{
  return value==='featured'||value==='standard'||value==='live'?value:null;
}
const profilePaths:Record<StorefrontSocial,RegExp>={
  Instagram:/^\/[a-z0-9_.]{1,32}\/?$/i,
  TikTok:/^\/@[a-z0-9_.]{1,32}\/?$/i,
  YouTube:/^\/(?:@[a-z0-9_.-]{1,60}|(?:channel|c|user)\/[a-z0-9_.-]{1,60})\/?$/i,
  X:/^\/[a-z0-9_]{1,20}\/?$/i,
  Facebook:/^\/[a-z0-9_.-]{1,65}\/?$/i,
};

export function socialLink(network:StorefrontSocial,value:unknown){
  if(typeof value!=='string'||value.length>200)return null;
  try{
    const url=new URL(value.trim());
    if(url.protocol!=='https:'||url.username||url.password||url.port||!profilePaths[network].test(url.pathname)||url.search||url.hash||
      !(storefrontSocialHosts[network] as readonly string[]).includes(url.hostname.toLowerCase()))return null;
    return url.href;
  }catch{return null;}
}
export function publicSocialLinks(value:BoutiqueSettings['store_social_links']){
  return (Object.keys(storefrontSocialHosts) as StorefrontSocial[]).flatMap(network=>{
    const href=socialLink(network,value?.[network]);
    return href?[{network,href}]:[];
  });
}

export const sellerShopHandle=(value:unknown)=>{
  if(typeof value!=='string'||!/^@?[A-Za-z0-9_]{3,38}$/.test(value)||['official','all'].includes(value.replace(/^@/,'').toLowerCase()))return null;
  return value.replace(/^@/,'');
};

export const storefrontAssetPath=/^[0-9a-f-]{36}\/storefront\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

export function ownedStorefrontAsset(path:unknown,sellerId:string):path is string{
  return typeof path==='string'&&storefrontAssetPath.test(path)&&path.startsWith(sellerId+'/');
}
