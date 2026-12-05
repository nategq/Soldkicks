import {listingFootwearCategories,listingFootwearCategoryLabels,type ListingFootwearCategory} from '@/lib/listing-footwear-category';

export default function ListingFootwearCategoryField({value,suggestion,onChange,required=true}:{
  value?:ListingFootwearCategory|null;
  suggestion?:ListingFootwearCategory|null;
  onChange?:(category:ListingFootwearCategory)=>void;
  required?:boolean;
}){
  return <fieldset className="min-w-0 space-y-2">
    <legend className="mb-1 font-semibold">Sneaker category</legend>
    <div className="inline-flex max-w-full flex-wrap gap-1 rounded-3xl border border-[#006BB6]/60 bg-zinc-950 p-1">
      {listingFootwearCategories.map(category=><label key={category} className="relative cursor-pointer">
        <input type="radio" name="footwear_category" value={category} required={required} className="peer sr-only"
          {...onChange?{checked:value===category,onChange:()=>onChange(category)}:{defaultChecked:value===category}}/>
        <span className="flex min-h-11 items-center rounded-full border border-transparent px-3 text-sm font-semibold peer-checked:border-[#006BB6] peer-checked:bg-[#103e64] peer-focus-visible:ring-2 peer-focus-visible:ring-[#F58426]">{listingFootwearCategoryLabels[category]}</span>
      </label>)}
    </div>
    {suggestion&&!value&&<p className="muted text-xs">Suggested: {listingFootwearCategoryLabels[suggestion]}. Choose a category to confirm.</p>}
  </fieldset>;
}
