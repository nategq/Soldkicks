export const storefrontLogo='/sold-kicks-mark.webp';

export const storefrontAccents={
  blue:{name:'Knicks blue',background:'#006BB6'},
  orange:{name:'Orange',background:'#A94905'},
  navy:{name:'Navy',background:'#101F3D'},
  plum:{name:'Plum',background:'#542560'},
  emerald:{name:'Emerald',background:'#086048'},
} as const;

export type StorefrontAccent=keyof typeof storefrontAccents;
export type StorefrontSettings={
  store_name:string|null;
  store_tagline:string|null;
  store_accent:StorefrontAccent|null;
  store_banner_path:string|null;
  bio:string|null;
};

export const storefrontImageExtensions:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};

export const storefrontLivePositions=['top-right','top-left','top-banner'] as const;
export type StorefrontLivePosition=(typeof storefrontLivePositions)[number];
export const storefrontLiveLabels:Record<StorefrontLivePosition,string>={
  'top-right':'Top-right',
  'top-left':'Top-left',
  'top-banner':'Top banner',
};

export function storefrontLivePosition(value:unknown):StorefrontLivePosition{
  return value==='top-left'||value==='top-banner'?value:'top-right';
}

// The @ prefix avoids collisions with app routes such as /marketplace and /live.
export const storefrontHref=(username:string)=>'/@'+encodeURIComponent(username);
