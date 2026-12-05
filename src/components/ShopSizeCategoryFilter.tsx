import Link from 'next/link';
import {footwearBrowseCategories,type FootwearBrowseCategory} from '@/lib/marketplace-browse';

export default function ShopSizeCategoryFilter({selected,href}:{
  selected:FootwearBrowseCategory;href:(category:FootwearBrowseCategory)=>string;
}){
  return <nav aria-label="Footwear sizing category" className="flex flex-wrap gap-2">
    {footwearBrowseCategories.map(([key,title])=><Link key={key} href={href(key)}
      className={'button min-h-11 '+(selected===key?'primary':'')}
      aria-current={selected===key?'page':undefined}>{title}</Link>)}
  </nav>;
}
