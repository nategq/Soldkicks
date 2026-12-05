import type {FootwearSizing} from './footwear-sizing';
import type {ListingFootwearCategory as FootwearCategory} from './listing-footwear-category';

export type BuyableVariant={
  listing_id:string;
  listing_group_id:string;
  us_size:number;
  size_system:'US'|'EU';
  footwear_sizing:FootwearSizing|null;
  footwear_category?:FootwearCategory|null;
  price_cents:number;
  available_units:number;
};

/** Validate the public response before mixing it into a currently displayed product. */
export function buyableVariants(data:unknown, group:string):BuyableVariant[]{
  if(!Array.isArray(data))return [];
  const ids=new Set<string>();
  const sizes=new Set<string>();
  const options:BuyableVariant[]=[];
  for(const value of data){
    if(!value||typeof value!=='object')continue;
    const it=value as Partial<BuyableVariant>;
    const slot=`${it.footwear_sizing}:${it.size_system}:${it.us_size}`;
    if(it.listing_group_id!==group||!it.listing_id||ids.has(it.listing_id)||
      it.us_size===undefined||!Number.isFinite(it.us_size)||it.us_size%0.5!==0||sizes.has(slot)||
      (it.size_system!=='US'&&it.size_system!=='EU')||
      (it.footwear_category!=null&&!['men','women','unisex','kids'].includes(it.footwear_category))||
      (it.footwear_category==='kids'?it.footwear_sizing!==null:(it.footwear_sizing!=='mens'&&it.footwear_sizing!=='womens'))||
      (it.size_system==='US'?(it.us_size<4||it.us_size>(it.footwear_category==='kids'?7:16)):(it.us_size<36||it.us_size>(it.footwear_category==='kids'?40:51)))||
      it.price_cents===undefined||!Number.isSafeInteger(it.price_cents)||(it.price_cents<500||it.price_cents>1_000_000)||
      it.available_units===undefined||!Number.isSafeInteger(it.available_units)||(it.available_units<1||it.available_units>10_000))continue;
    ids.add(it.listing_id);
    sizes.add(slot);
    options.push(it as BuyableVariant);
  }
  return options.sort((a,b)=>(a.footwear_sizing??'').localeCompare(b.footwear_sizing??'')||a.size_system.localeCompare(b.size_system)||a.us_size-b.us_size);
}

export function selectedVariant(options:BuyableVariant[], selected:string|null, preferred:string){
  return options.find(it=>it.listing_id===selected)??options.find(it=>it.listing_id===preferred)??options[0]??null;
}

// Keep the picker in step with the existing $10,000 order amount limit.
export function maximumVariantQuantity(variant:BuyableVariant) {
  return Math.min(variant.available_units,Math.floor(1_000_000/variant.price_cents));
}

export function availableQuantity(requested:number, variant:BuyableVariant|null){
  return variant?Math.max(1,Math.min(Number.isSafeInteger(requested)?requested:1,maximumVariantQuantity(variant))):1;
}
