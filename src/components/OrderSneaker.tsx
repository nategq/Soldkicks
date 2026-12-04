import Image from 'next/image';

type Sneaker = {sneaker_title: string | null; sneaker_size: number | null; sneaker_size_system: string | null; sneaker_photo: string | null; listing_apparel_size?: string | null};

export default function OrderSneaker({item}: {item: Sneaker}) {
  return <div className="flex items-center gap-3">
    {item.sneaker_photo && <Image unoptimized width={64} height={64} src={item.sneaker_photo}
      alt="" className="size-16 rounded-lg object-cover"/>}
    <div>
      <h3 className="font-semibold">{item.sneaker_title || 'Order item'}</h3>
      {item.listing_apparel_size ? <p>Size {item.listing_apparel_size}</p> : item.sneaker_size !== null && <p>{item.sneaker_size_system ?? 'US'} size {item.sneaker_size}</p>}
    </div>
  </div>;
}
