import type {FootwearSizing} from '@/lib/footwear-sizing';
import type {FootwearCategory} from '@/lib/market';
import LocalizedFootwear from './LocalizedFootwear';
import Image from 'next/image';

type Sneaker = {sneaker_title: string | null; sneaker_size: number | null; sneaker_size_system: string | null; sneaker_photo: string | null; sneaker_footwear_sizing?:FootwearSizing|null; sneaker_footwear_category?:FootwearCategory|null; listing_apparel_size?: string | null};

// Orders retain the title as written at purchase. Use only known chart-brand
// prefixes, never a mutable join back into current inventory.
function snapshotBrand(title:string|null){
  return title?.match(/^(Nike|(?:Air )?Jordan|Adidas|New Balance)(?=\s|$)/i)?.[1].replace(/^Air Jordan$/i,'Jordan')??'';
}

export default function OrderSneaker({item}: {item: Sneaker}) {
  return <div className="flex items-center gap-3">
    {item.sneaker_photo && <Image unoptimized width={64} height={64} src={item.sneaker_photo}
      alt="" className="size-16 rounded-lg object-cover"/>}
    <div>
      <h3 className="font-semibold">{item.sneaker_title || 'Order item'}</h3>
      {item.listing_apparel_size ? <p>Size {item.listing_apparel_size}</p> : item.sneaker_size !== null && <LocalizedFootwear item={{brand:snapshotBrand(item.sneaker_title),us_size:item.sneaker_size,size_system:item.sneaker_size_system??undefined,footwear_sizing:item.sneaker_footwear_sizing,footwear_category:item.sneaker_footwear_category}}/>}
    </div>
  </div>;
}
