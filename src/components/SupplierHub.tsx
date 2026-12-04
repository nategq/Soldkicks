import Link from 'next/link';
import SupplierHubPanel from './SupplierHubPanel';
import {supplierHubData} from '@/lib/supplier-catalog-server';
import {supplierFulfillmentQueue} from '@/lib/supplier-fulfillment-server';

export default async function SupplierHub({scope}:{scope:'official'|'seller'}){
  const [catalog,queue]=await Promise.all([supplierHubData(scope),supplierFulfillmentQueue(scope)]);
  return <section className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-2">
        <p className="text-sm font-semibold text-[#F58426]">{scope==='official'?'SoldKicks Official':'Seller Studio'}</p>
        <h1>Dropship Suppliers</h1>
        <p className="muted max-w-2xl">{scope==='official'?'Imports are published as SoldKicks Official Drops.':'Imports go to your storefront. Independent seller checkout stays in preview until Stripe Connect is ready.'}</p>
      </div>
      <Link className="button" href={scope==='official'?'/admin/official-drops':'/sell?view=listings'}>Manage listings</Link>
    </div>
    <SupplierHubPanel scope={scope} connections={catalog.connections} items={catalog.items} officialSuppliers={catalog.officialSuppliers} canImport={catalog.canImport}/>
    <section className="panel space-y-4" id="supplier-fulfillment">
      <h2>Supplier fulfillment</h2>
      <p className="muted text-sm">Paid live dropship orders appear here. Export only to the designated supplier. A supplier that accepts tracking callbacks can update shipping automatically; you can also enter tracking in your order tools.</p>
      {queue.length?<ul className="divide-y divide-zinc-800">{queue.map(order=><li key={order.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
        <div className="min-w-0"><p className="break-words font-semibold">{order.title}</p><p className="muted text-sm">{order.status.replaceAll('_',' ')}</p></div>
        {order.canExport&&<a className="button" href={'/api/supplier-fulfillment/orders/'+order.id+'/export?scope='+scope}>Export supplier order</a>}
      </li>)}</ul>:<p className="muted text-sm">No paid supplier orders are waiting.</p>}
    </section>
  </section>;
}
