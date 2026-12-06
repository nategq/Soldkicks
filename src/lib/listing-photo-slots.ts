export const listingPhotoSlots=[
  {id:'cover',label:'Outer Side (Main Cover)',hint:'Use the clearest full side photo of the actual pair.'},
  {id:'heel',label:'Heel / Opposite Side',hint:'Show the heel or the opposite side of the pair.'},
  {id:'label',label:'Inside Size Tag & Box Label',hint:'Show the inside size tag and, if you have the box, show its label too. Use an extra photo if needed.'},
  {id:'outsole',label:'Outsole / Tread',hint:'Show the full sole and any tread wear.'},
  {id:'flaws',label:'Close-Up / Flaws',hint:'Show the wear or factory defect clearly. Add extra close-ups if needed.'},
] as const;

export type ListingPhotoSlot=typeof listingPhotoSlots[number]['id'];
export type ListingPhotoSlots=Partial<Record<ListingPhotoSlot,string>>;

export const requiresListingFlawPhoto=(condition:string,detail?:string)=>
  condition==='Pre-Owned'||detail==='b-grade';

export function isListingPhotoSlotRequired(slot:ListingPhotoSlot,condition:string,detail?:string){
  return slot==='cover'||slot==='heel'||slot==='label'||(slot==='flaws'&&requiresListingFlawPhoto(condition,detail));
}

export function validateListingPhotoSlots(
  photos:readonly string[],slots:ListingPhotoSlots,condition:string,detail?:string,
){
  const required=listingPhotoSlots.filter(slot=>isListingPhotoSlotRequired(slot.id,condition,detail));
  const missing=required.filter(slot=>!slots[slot.id]);
  if(missing.length)return 'Add the required photos: '+missing.map(slot=>slot.label).join(', ')+'.';
  if(slots.cover!==photos[0])return 'Set the Outer Side photo as the main cover.';
  const used=Object.values(slots);
  if(new Set(used).size!==used.length)return 'Choose a different photo for each slot.';
  if(used.some(path=>!photos.includes(path)))return 'Every photo slot must match a photo on this listing.';
  return null;
}

export const listingBGradePrefix='Factory defect / B-grade.';
export function validateListingBGrade(condition:string,flaws:string){
  return condition==='Deadstock'&&flaws.startsWith(listingBGradePrefix)
    && /[\p{L}\p{N}]/u.test(flaws.slice(listingBGradePrefix.length));
}

export function guidedKidsSize(system:string,size:number,sizing?:string|null){
  return system==='US'&&sizing==null&&size>=3.5&&size<=7&&Number.isInteger(size*2);
}
