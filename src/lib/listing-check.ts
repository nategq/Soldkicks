export type ListingCheckDraft={
  brand:string; size:string; sizeSystem:string; color:string; condition:string; price:string; authentic:boolean;
  photos:ReadonlyArray<{type:string;size:number}>;
};
type CheckRules={
  brand:(value:string)=>boolean; price:(cents:number)=>boolean;
  sizeBounds:(system:string)=>{min:number;max:number}|undefined;
  colors:readonly string[]; conditions:readonly string[];
  minPhotos:number;maxPhotos:number;
};
export const listingCheckImageTypes=['image/jpeg','image/png','image/webp'] as const;
export const listingCheckImageLimit=8*1024*1024;
export function listingCheck(draft:ListingCheckDraft,rules:CheckRules){
  const bounds=rules.sizeBounds(draft.sizeSystem);
  const size=/^\d+(?:\.\d+)?$/.test(draft.size.trim())?Number(draft.size):NaN;
  const price=/^\d+(?:\.\d{1,2})?$/.test(draft.price.trim())?Math.round(Number(draft.price)*100):NaN;
  const photoCount=draft.photos.length;
  const supported=draft.photos.every(photo=>photo.size>0&&photo.size<=listingCheckImageLimit
    &&listingCheckImageTypes.some(type=>type===photo.type));
  return [
    {label:'Brand',pass:rules.brand(draft.brand),hint:'Enter a brand name (up to 64 characters).'},
    {label:'Size',pass:!!bounds&&Number.isFinite(size)&&size>=bounds.min&&size<=bounds.max&&Number.isInteger(size*2),hint:bounds?`Choose a ${draft.sizeSystem} size from ${bounds.min}–${bounds.max} in half sizes.`:'Choose US or EU sizing.'},
    {label:'Color',pass:rules.colors.includes(draft.color),hint:'Choose a main color.'},
    {label:'Condition',pass:draft.condition!=='Not specified'&&rules.conditions.includes(draft.condition),hint:'Choose the condition that matches your pair.'},
    {label:'Fixed price',pass:Number.isFinite(price)&&rules.price(price),hint:'Enter a valid fixed price in U.S. dollars, with up to two decimal places.'},
    {label:'Photos',pass:photoCount>=rules.minPhotos&&photoCount<=rules.maxPhotos&&supported,hint:!supported?'Use JPG, PNG or WebP files up to 8 MB each.':`Choose ${rules.minPhotos}–${rules.maxPhotos} photos of the actual pair.`},
    {label:'Authenticity',pass:draft.authentic,hint:'Confirm that the pair you would list is authentic.'},
  ];
}
