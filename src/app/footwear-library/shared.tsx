import Image from 'next/image';
import {footwearLibraryReferenceUrl} from '@/lib/footwear-library-filters';

const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const counts=new Intl.NumberFormat('en-US');
export function retailPrice(cents:number|null){
  return cents!==null&&Number.isSafeInteger(cents)&&cents>=0 ? dollars.format(cents/100) : 'Not available';
}
export function inventoryCount(quantity:number){
  return quantity>0 ? counts.format(quantity)+(quantity===1?' pair available':' pairs available') : 'Currently unavailable';
}
export function ProductPhoto({path,alt}:{path:string|null;alt:string}){
  const src=footwearLibraryReferenceUrl(path,process.env.NEXT_PUBLIC_SUPABASE_URL);
  const filename=path?.split('/').at(-1);
  const credit=filename==='BLUNDSTONE-990-0-shoe.jpg'?'Blundstone_BL_990.jpg':
    filename==='THOROGOOD-804-4200-0-shoe.jpg'?'Thorogood_american_heritage_804_4200_work_boots.jpg':null;
  return src?<figure className="space-y-1">
    <Image src={src} alt={alt} unoptimized width={400} height={300} className="aspect-[4/3] w-full rounded-lg bg-black object-contain"/>
    {credit&&<figcaption className="text-xs text-zinc-300">
      Photo © <a className="underline" href="https://bestformyfeet.com/">Victor Adrian</a>{' · '}
      <a className="underline" href={'https://commons.wikimedia.org/wiki/File:'+credit}>Source</a>{' · '}
      <a className="underline" href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>{' · Cropped'}
    </figcaption>}
  </figure>:<p className="flex aspect-[4/3] items-center justify-center rounded-lg border border-dashed border-[#006BB6]/60 bg-black p-3 text-center text-sm text-zinc-300">
    No approved photo available
  </p>;
}
