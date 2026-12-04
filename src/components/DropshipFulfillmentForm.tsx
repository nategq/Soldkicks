import {fulfillViaSupplier} from '@/app/orders/[id]/fulfillment';
import {shippingCarriers} from '@/lib/orders';
import type {SupplierOrder} from '@/lib/supplier-orders';

export function SupplierOrderSummary({supplier}:{supplier?:SupplierOrder}){
  if(!supplier)return null;
  let source:string|undefined;
  try{
    if(supplier.supplier_url){
      const url=new URL(supplier.supplier_url);
      if(url.protocol==='https:'&&!url.username&&!url.password)source=url.href;
    }
  }catch{/* Do not link malformed supplier references. */}
  return <div className="text-sm break-words">
    <p>Supplier: {supplier.supplier_name} · SKU {supplier.supplier_sku}</p>
    {source&&<a className="underline" href={source} target="_blank" rel="noopener noreferrer">Open supplier source</a>}
    {supplier.supplier_order_id&&<p>Supplier order ID: {supplier.supplier_order_id}</p>}
  </div>;
}

export default function DropshipFulfillmentForm({orderId,source}:{orderId:string;source:'seller'|'admin'}){
  return <details className="space-y-2"><summary className="cursor-pointer font-semibold">Fulfill via Supplier</summary>
    <p className="muted text-sm">Place the order with your supplier first. Only share the delivery details needed for this shipment.</p>
    <form action={fulfillViaSupplier.bind(null,orderId,source)} className="flex flex-wrap items-end gap-3">
      <label>Supplier order ID<input name="supplier_order_id" required maxLength={100}/></label>
      <label>Shipping carrier<select name="carrier" required defaultValue="">
        <option value="" disabled>Choose carrier</option>
        {shippingCarriers.map(carrier=><option key={carrier}>{carrier}</option>)}
      </select></label>
      <label>Tracking number<input name="tracking" required maxLength={48} autoComplete="off"/></label>
      <button>Save tracking &amp; notify buyer</button>
    </form>
  </details>;
}
