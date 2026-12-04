import {fulfillViaSupplier} from '@/app/orders/[id]/fulfillment';
import {shippingCarriers} from '@/lib/orders';

export default function DropshipFulfillmentForm({orderId,source}:{orderId:string;source:'seller'|'admin'}){
  return <details className="space-y-2"><summary className="cursor-pointer font-semibold">Fulfill via Supplier</summary>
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
