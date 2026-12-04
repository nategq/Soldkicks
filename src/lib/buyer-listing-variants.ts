export type BuyableVariant={
  listing_id:string;
  listing_group_id:string;
  us_size:number;
  size_system:'US'|'EU';
  price_cents:number;
  available_units:number;
};

/** Validate the public response before mixing it into a currently displayed product. */
export function buyableVariants(data:unknown, group:string):BuyableVariant[]{
  if(!Array.isArray(data))return [];
  const ids=new Set<string>();
  const sizes=new Set<number>();
  const options:BuyableVariant[]=[];
  for(const value of data){
    if(!value||typeof value!=='object')continue;
    const it=value as Partial<BuyableVariant>;
    if(it.listing_group_id!==group||!it.listing_id||ids.has(it.listing_id)||
      it.us_size===undefined||!Number.isFinite(it.us_size)||sizes.has(it.us_size)||
      (it.size_system!=='US'&&it.size_system!=='EU')||
      it.price_cents===undefined||!Number.isSafeInteger(it.price_cents)||(it.price_cents<500||it.price_cents>1_000_000)||
      it.available_units===undefined||!Number.isSafeInteger(it.available_units)||(it.available_units<1||it.available_units>10_000))continue;
    ids.add(it.listing_id);
    sizes.add(it.us_size);
    options.push(it as BuyableVariant);
  }
  return options.sort((a,b)=>a.us_size-b.us_size);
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
