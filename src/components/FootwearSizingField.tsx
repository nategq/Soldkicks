import ShoeSizeGuide from '@/components/ShoeSizeGuide';

export default function FootwearSizingField({value,brand,required=false}:{
  value?:'mens'|'womens'|null;
  brand?:string;
  required?:boolean;
}){
  return <div className="min-w-0 space-y-2">
    <fieldset>
      <legend className="mb-1 font-semibold">Footwear sizing</legend>
      <div className="inline-flex max-w-full flex-wrap gap-1 rounded-3xl border border-[#006BB6]/60 bg-zinc-950 p-1">
        {([['mens','Men’s'],['womens','Women’s']] as const).map(([key,label])=><label key={key} className="relative cursor-pointer">
          <input className="peer sr-only" type="radio" name="footwear_sizing" value={key} defaultChecked={value===key} required={required}/>
          <span className="flex min-h-11 items-center rounded-full border border-transparent px-4 text-sm font-semibold peer-checked:border-[#006BB6] peer-checked:bg-[#103e64] peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-[#F58426]">{label}</span>
        </label>)}
      </div>
    </fieldset>
    <p className="muted text-xs">Use the sizing and number printed on the box or shoe label.</p>
    <ShoeSizeGuide brand={brand}/>
  </div>;
}
