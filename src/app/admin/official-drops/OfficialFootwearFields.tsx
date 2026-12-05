'use client';

import {useState} from 'react';
import FootwearSizingField from '@/components/FootwearSizingField';
import ListingFootwearCategoryField from '@/components/ListingFootwearCategoryField';
import type {FootwearSizing} from '@/lib/footwear-sizing';
import {suggestListingFootwearCategory,type ListingFootwearCategory} from '@/lib/listing-footwear-category';

export default function OfficialFootwearFields({initial,brand,model,size,required}:{
  initial?:ListingFootwearCategory|null;
  brand?:string;
  model?:string;
  size?:FootwearSizing|null;
  required:boolean;
}){
  const [category,setCategory]=useState(initial??null);
  return <div className="space-y-2 sm:col-span-2">
    <ListingFootwearCategoryField value={category} suggestion={suggestListingFootwearCategory(model)} onChange={setCategory} required={required}/>
    {category==='kids'
      ?<p className="muted text-xs">Use the exact grade-school size on the label: US 4Y–7Y or EU 36–40.</p>
      :<FootwearSizingField value={size} brand={brand} required={required||Boolean(size)}/>}
  </div>;
}
