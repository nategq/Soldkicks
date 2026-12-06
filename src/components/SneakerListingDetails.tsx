import Link from 'next/link';
import {readListingShipping,shippingText} from '@/lib/seller-listing-presets';
import {boxLabels,conditionLabels,formattedFootwearSize,type Listing} from '@/lib/market';
import {readListingDescription,separateOfficialDelivery} from '@/lib/structured-listing-description';

export default function SneakerListingDetails({item,chooseSize,checkoutEnabled}:{item:Listing;chooseSize:boolean;checkoutEnabled:boolean}){
  const structured=readListingShipping(item.description);
  const sellerShipping=!item.is_official&&!item.is_dropship&&structured.shipping?shippingText(structured.shipping):null;
  const details=readListingDescription(structured.description);
  const {about,delivery}=separateOfficialDelivery(details.about,item.is_official===true);
  const category=item.footwear_category==='kids'?'GS / Kids':item.footwear_category==='women'?'Women’s':
    item.footwear_category==='men'?'Men’s':item.footwear_category==='unisex'?'Unisex':null;
  const size=chooseSize?'Choose an available size below':[
    item.footwear_category==='kids'?(item.size_system??'US')+' '+item.us_size:formattedFootwearSize(item.us_size,item.size_system,item.footwear_sizing),category,
  ].filter(Boolean).join(' · ');
  const originalBox=boxLabels[item.box_status]??'Box status not specified';
  const condition=item.condition==='Deadstock'&&details.noLid?'Brand new · box missing lid':conditionLabels[item.condition]??'Not specified';
  const shipRange=item.shipping_min_days!=null&&item.shipping_max_days!=null
    ?(item.shipping_min_days===item.shipping_max_days?String(item.shipping_min_days):item.shipping_min_days+'–'+item.shipping_max_days):null;
  const specs=[
    ['Brand',item.brand],
    ['Exact Model & Edition',item.model_name],
    ['Official Colorway',details.colorway||null],
    ['Manufacturer SKU / Style Code',item.style_code_sku],
    ['Size',size],
    ['Condition',condition],
    ...(item.main_color&&!details.colorway?[['Main Color',item.main_color]]:[]),
  ];
  return <div className="space-y-3 text-sm">
    <section className="space-y-2 rounded-xl border border-zinc-800 p-3" aria-label="Sneaker specifications">
      <h4 className="font-bold">Specs</h4>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
        {specs.map(([label,value])=><div className="min-w-0" key={label}><dt className="muted text-xs">{label}</dt>
          <dd className="wrap-break-word font-semibold">{value?.trim()||'Not specified'}</dd></div>)}
      </dl>
    </section>
    <section className="space-y-2 rounded-xl border border-zinc-800 p-3" aria-label="Listing description">
      <h4 className="font-bold">About This Pair</h4>
      <p className="whitespace-pre-wrap wrap-break-word">{about||'Materials and fit details were not provided for this listing.'}</p>
      {!item.is_official&&item.listing_type!=='buy_now'&&<p className="muted text-xs">
        {item.listing_type==='timed_auction'?'Timed Auction: follow this listing’s countdown and check its bidding status.':'Live Auction: watch the host and follow the clock in their Live Room.'}
        {' '}Preview auctions don’t accept real payments. <Link className="underline" href="/auction-rules">Auction Rules</Link>
      </p>}
      <h4 className="font-bold">Included in Box</h4>
      <p className="whitespace-pre-wrap wrap-break-word">{details.included||originalBox}{details.noLid&&' · Box lid not included'}</p>
      {(details.flaws||item.condition==='Pre-Owned')&&<><h4 className="font-bold">Flaw Notes</h4>
        <p className="whitespace-pre-wrap wrap-break-word">{details.flaws||'No flaw notes were provided. Check all listing photos before ordering.'}</p></>}
    </section>
    <section className="space-y-2 rounded-xl border border-zinc-800 p-3" aria-label="Authenticity, shipping and returns">
      <h4 className="font-bold">Authenticity, Shipping &amp; Returns</h4>
      <Link href="/buyer-protection" className="inline-flex w-fit rounded-full border border-[#006BB6]/85 px-2 py-0.5 text-xs font-semibold text-sky-200">SoldKicks Buyer Protection</Link>
      <ul className="list-disc space-y-1 pl-4">
        <li>{item.is_official?'Sold by SoldKicks Official. ':'Sellers are required to list authentic items. '}<Link className="underline" href="/authenticity">Authenticity Policy</Link></li>
        <li>{checkoutEnabled?'Pay securely through Stripe Checkout.':'Checkout availability depends on the listing and payment mode.'}</li>
        {sellerShipping?.dispatch&&<li>Estimated dispatch: {sellerShipping.dispatch.toLowerCase()}.</li>}
        {sellerShipping?.delivery&&<li>Estimated tracked U.S. delivery: {sellerShipping.delivery}.</li>}
        {shipRange&&<li>{'Estimated to ship in '+shipRange+' days'+(item.is_dropship?' from a supplier.':'.')}</li>}
        {!delivery&&!shipRange&&!sellerShipping?.delivery&&<li>Check your order for tracking and carrier delivery updates after dispatch.</li>}
        {delivery&&<li>{delivery}</li>}
        <li>For order issues and refund eligibility, see <Link className="underline" href="/buyer-protection">Buyer Protection</Link> and the <Link className="underline" href="/terms">Terms</Link>.</li>
      </ul>
    </section>
  </div>;
}
