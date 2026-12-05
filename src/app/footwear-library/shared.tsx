import Image from 'next/image';
import ReferencePhotoCredit from '@/components/ReferencePhotoCredit';
import {referencePhotoCredit} from '@/lib/reference-photo-credit';
import {footwearLibraryReferenceUrl} from '@/lib/footwear-library-filters';

const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const counts=new Intl.NumberFormat('en-US');
export function productDescription(description:string|null){
  const clean=description?.trim();
  return clean&&!clean.startsWith('Product identity: https://')?clean.slice(0,320):null;
}
export function retailPrice(cents:number|null){
  return cents!==null&&Number.isSafeInteger(cents)&&cents>=0 ? dollars.format(cents/100) : 'Not available';
}
export function inventoryCount(quantity:number){
  return quantity>0 ? counts.format(quantity)+(quantity===1?' pair available':' pairs available') : 'Currently unavailable';
}
export function ProductPhoto({path,alt}:{path:string|null;alt:string}){
  const src=footwearLibraryReferenceUrl(path,process.env.NEXT_PUBLIC_SUPABASE_URL);
  return src?<figure className="space-y-1">
    <Image src={src} alt={alt} unoptimized width={400} height={300} className="aspect-[4/3] w-full rounded-lg bg-black object-contain"/>
    {referencePhotoCredit(path)&&<figcaption className="text-xs text-zinc-300"><ReferencePhotoCredit path={path}/></figcaption>}
  </figure>:<p className="flex aspect-[4/3] items-center justify-center rounded-lg border border-dashed border-[#006BB6]/60 bg-black p-3 text-center text-sm text-zinc-300">
    No approved photo available
  </p>;
}
