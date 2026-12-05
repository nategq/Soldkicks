import Link from 'next/link';
import {sellerCatalogHref,sellerCatalogOptions,sellerCategoryFilters,type SellerCategoryFilter} from '@/lib/seller-catalog-navigation';

export default function ShopCategoryFilters({baseHref,filter,listing,swipe=false,onNavigate}:{
  baseHref:string;filter:SellerCategoryFilter;listing?:string|null;swipe?:boolean;onNavigate?:()=>void;
}){
  return <nav aria-label={swipe?'Swipe sneaker categories':'Shop sneaker categories'} className="flex flex-wrap items-center gap-1.5">
    {sellerCategoryFilters.map(({value,label})=>{
      const href=sellerCatalogOptions(sellerCatalogHref(baseHref,listing,1,'catalog'),value,swipe);
      const cls='inline-flex min-h-10 items-center whitespace-nowrap rounded-full border px-3 text-sm font-semibold ';
      return value===filter
        ?<span key={value} aria-current="page" className={cls+'border-[#F58426] bg-[#F58426]/15 text-[#ffc89a]'}>{label}</span>
        :<Link key={value} href={href} onClick={onNavigate} className={cls+'border-[#006BB6]/70 text-sky-100 hover:border-[#F58426]'}>{label}</Link>;
    })}
  </nav>;
}
