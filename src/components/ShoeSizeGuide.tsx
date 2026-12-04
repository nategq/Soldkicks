import {footwearGuides,shoeSizeGuide} from '@/lib/footwear-sizing';

const womenSizes=Array.from({length:15},(_,index)=>5+index/2);

export default function ShoeSizeGuide({brand}:{brand?:string|null}){
  const guide=shoeSizeGuide(brand);
  const shown=guide?[guide]:footwearGuides;
  return <details className="max-w-full rounded-xl border border-[#006BB6]/40 px-3 py-2">
    <summary className="min-h-9 cursor-pointer text-sm font-semibold text-blue-100">Women’s shoe size chart</summary>
    <p className="muted mb-2 text-xs">Compare US sizes by brand. Fit and width can vary by model; use the size printed on the shoe and consult the brand chart for EU or extended sizes.</p>
    <div className="max-h-64 overflow-auto">
      <table className="w-full table-auto text-left text-xs tabular-nums">
        <caption className="sr-only">US women’s and comparable US men’s shoe sizes</caption>
        <thead><tr><th scope="col" className="px-1 py-1">US Women’s</th>{shown.map(s=><th key={s.name} scope="col" className="px-1 py-1">{s.name} Men’s</th>)}</tr></thead>
        <tbody>{womenSizes.map(w=><tr key={w} className="border-t border-white/10">
          <th scope="row" className="px-1 py-1 font-semibold">{w}</th>{shown.map(s=><td key={s.name} className="px-1 py-1">{w-s.difference}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">{shown.map(s=><a key={s.name} href={s.url} target="_blank" rel="noreferrer" className="underline">{s.name} official guide</a>)}</p>
  </details>;
}
