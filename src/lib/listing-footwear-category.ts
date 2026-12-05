export const listingFootwearCategories=['men','women','unisex','kids'] as const;
export type ListingFootwearCategory=(typeof listingFootwearCategories)[number];
export const listingFootwearCategoryLabels:Record<ListingFootwearCategory,string>={
  men:'Men’s',women:'Women’s',unisex:'Unisex',kids:'GS / Kids',
};

export function isListingFootwearCategory(value:unknown):value is ListingFootwearCategory{
  return typeof value==='string'&&listingFootwearCategories.some(category=>category===value);
}

// Suggest only from explicit audience markers, never from the size number alone.
export function suggestListingFootwearCategory(...texts:(string|null|undefined)[]):ListingFootwearCategory|null{
  const words=texts.filter(Boolean).join(' ').normalize('NFKC');
  const women=/\b(?:WMNS|WOMEN(?:['’]S|S)?|LADIES)\b|\(\s*W\s*\)/i.test(words);
  const men=/\b(?:MENS|MEN(?:['’]S)?)\b|\(\s*M\s*\)/i.test(words);
  const kids=/\b(?:GS|GRADE[ -]SCHOOL|YOUTH|KIDS|JUNIORS?)\b|\b(?:[3-7](?:\.5)?)Y\b/i.test(words);
  if(/\bUNISEX\b/i.test(words))return kids?null:'unisex';
  if(Number(women)+Number(men)+Number(kids)!==1)return null;
  return kids?'kids':women?'women':men?'men':null;
}

export function postedFootwearRange(system:'US'|'EU',sizing?:string|null){
  if(sizing==='youth')return system==='US'?{min:4,max:7}:{min:36,max:40};
  return system==='US'?{min:4,max:16}:{min:36,max:51};
}
