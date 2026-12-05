import {officialLiveCheckoutEnabled} from '@/lib/official-checkout-policy';
import Link from 'next/link';
import {OfficialPriceFields} from '@/components/DropshipFields';
import OfficialFootwearFields from './OfficialFootwearFields';
import {listingFootwearCategoryLabels,type ListingFootwearCategory} from '@/lib/listing-footwear-category';
import {footwearSizingLabels} from '@/lib/footwear-sizing';
import OrderAddress from '@/components/OrderAddress';
import {requireAdministrator} from '@/lib/administrator';
import {boxes,brands,colors,conditions,dollars,listingSize,sizeSystems,type Listing} from '@/lib/market';
import {paidOrderStatuses,shippingCarriers} from '@/lib/orders';
import {admin} from '@/lib/server';
import {fulfillOrder,saveInventory,saveSupplier} from './actions';
import PhotoInput from './PhotoInput';
import MarketPriceEstimator from './MarketPriceEstimator';

const base='/admin/official-drops';
const pageSize=24;
const listingColumns='id,brand,model_name,style_code_sku,us_size,size_system,footwear_sizing,footwear_category,product_category,condition,box_status,main_color,description,price_cents,status,is_official,is_dropship,listing_group_id';
type Item=Pick<Listing,'id'|'brand'|'model_name'|'style_code_sku'|'us_size'|'size_system'|'footwear_sizing'|'product_category'|'condition'|'box_status'|'main_color'|'description'|'price_cents'|'status'|'is_official'>&{is_dropship:boolean;listing_group_id:string|null;footwear_category:ListingFootwearCategory|null};
type Supplier={id:string;name:string;contact:string;approved:boolean;active:boolean};
type Costs={supplier_id:string|null;wholesale_cents:number;shipping_cents:number;fulfillment_cents:number};
type Inventory=Costs&{listing_id:string;sourcing_reference:string;available_units:number;enabled:boolean};
type OrderCosts=Costs&{processing_fee_cents:number|null;refunded_cents:number;assigned_at:string|null};
type Order={id:string;status:string;amount_cents:number;quantity:number|null;unit_price_cents:number|null;payment_livemode:boolean;is_dropship:boolean;sneaker_title:string;
  shipping:Parameters<typeof OrderAddress>[0]['shipping']|null;shipping_carrier:string|null;tracking_number:string|null;
  detail:OrderCosts};
const feedback:Record<string,string>={
  saved:'Changes saved.',
  'variants-unavailable':'Size inventory is not enabled. No listing was saved.',
  'inventory-error':'Listing could not be saved. Check listing fields, photo uploads, stock and supplier approval.',
  'supplier-error':'Supplier could not be saved.',
  'fulfillment-error':'Order could not be updated. Check payment status, shipping address, tracking and supplier approval.',
};

function SupplierOptions({suppliers}:{suppliers:Supplier[]}){
  return <><option value="">SoldKicks fulfills</option>{suppliers.map(supplier=>
    <option key={supplier.id} value={supplier.id} disabled={!supplier.approved||!supplier.active}>
      {supplier.name}{!supplier.approved||!supplier.active?' (unavailable)':''}
    </option>)}</>;
}

function SupplierForm({supplier}:{supplier?:Supplier}){
  return <form className="space-y-3 p-3" action={saveSupplier.bind(null,supplier?.id??null)}>
    <label>Supplier name<input name="name" required maxLength={160} defaultValue={supplier?.name}/></label>
    <label>Private contact details<textarea name="contact" maxLength={1000} defaultValue={supplier?.contact}/></label>
    <label><input type="checkbox" name="approved" defaultChecked={supplier?.approved}/> Approved</label>
    <label><input type="checkbox" name="active" defaultChecked={supplier?.active??true}/> Active</label>
    <button>Save supplier</button>
  </form>;
}

function CostField({name,label,cents}:{name:string;label:string;cents:number}){
  return <label>{label}<input type="number" required min={name==='price'?5:0} max={10000} step="0.01"
    name={name} defaultValue={(cents/100).toFixed(2)}/></label>;
}

function InventoryForm({item,inventory,suppliers,userId}:{item?:Item;inventory?:Inventory;suppliers:Supplier[];userId:string}){
  const price=item?.price_cents??0;
  const estimate=price-(inventory?.wholesale_cents??0)-(inventory?.shipping_cents??0)-(inventory?.fulfillment_cents??0);
  return <form className="space-y-3 p-3" action={saveInventory.bind(null,item?.id??null)}>
    {item&&!item.is_official&&<input type="hidden" name="designation" value="on"/>}
    {inventory&&<p>Available stock {inventory.available_units} · {inventory.enabled?'Published':'Unpublished'} ·
      {' '}Estimated gross profit {dollars(estimate)} ({(100*estimate/price).toFixed(1)}%) before payment fees and refunds</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Brand<input name="brand" list="official-brands" required maxLength={64} defaultValue={item?.brand} readOnly={Boolean(item?.listing_group_id)}/></label>
      <label>Sneaker name<input name="model_name" required maxLength={100} defaultValue={item?.model_name} readOnly={Boolean(item?.listing_group_id)}/></label>
      <label>Style code<input name="style_code_sku" maxLength={64} defaultValue={item?.style_code_sku} readOnly={Boolean(item?.listing_group_id)}/></label>
      {item?.product_category!=='streetwear'&&(item?.listing_group_id
        ?<div><input name="footwear_category" type="hidden" value={item.footwear_category??''}/><p>{item.footwear_category?listingFootwearCategoryLabels[item.footwear_category]:'Category not specified'}</p><label>Footwear sizing<input name="footwear_sizing" type="hidden" value={item.footwear_sizing??''}/><span className="block">{item.footwear_sizing?footwearSizingLabels[item.footwear_sizing]:item.footwear_category==='kids'?'GS / Kids':'Unspecified'}</span></label></div>
        :<OfficialFootwearFields initial={item?.footwear_category} size={item?.footwear_sizing} brand={item?.brand} model={item?.model_name} required={!item||!item.is_official}/>)}
      {item?.listing_group_id?<label>Size system<input name="size_system" value={item.size_system??'US'} readOnly/></label>
        :<label>Size system<select name="size_system" defaultValue={item?.size_system??'US'}>{sizeSystems.map(value=><option key={value}>{value}</option>)}</select></label>}
      <label>Size<input name="us_size" type="number" required min={4} max={51} step="0.5" defaultValue={item?.us_size} readOnly={Boolean(item?.listing_group_id)}/></label>
      <label>Condition<select name="condition" required defaultValue={item?.condition==='Not specified'?'':item?.condition??''}>
        <option value="">Choose condition</option>{conditions.slice(1).map(value=><option key={value}>{value}</option>)}
      </select></label>
      <label>Box status<select name="box_status" defaultValue={item?.box_status??'Not specified'}>{boxes.map(value=><option key={value}>{value}</option>)}</select></label>
      <label>Color<select name="main_color" defaultValue={item?.main_color??''}><option value="">Choose color</option>
        {colors.map(value=><option key={value}>{value}</option>)}</select></label>
      {item?<CostField name="price" label="Retail selling price ($)" cents={item.price_cents}/>
        :<OfficialPriceFields defaultPrice="5.00" allowVariants={process.env.LISTING_VARIANTS_ENABLED==='true'}/>}
      <CostField name="wholesale" label="Wholesale cost per pair ($)" cents={inventory?.wholesale_cents??0}/>
      <CostField name="shipping" label="Shipping cost per pair ($)" cents={inventory?.shipping_cents??0}/>
      <CostField name="fulfillment" label="Fulfillment cost per pair ($)" cents={inventory?.fulfillment_cents??0}/>
      {item?.listing_group_id?<label>Supplier<input value="SoldKicks fulfills" readOnly/></label>
        :<label>Supplier<select name="supplier" defaultValue={inventory?.supplier_id??''}><SupplierOptions suppliers={suppliers}/></select></label>}
      <label>{inventory?'Change available stock (positive or negative units)':'Available stock'}
        <input type="number" name="units" required min={inventory?-10000:0} max={10000} defaultValue={inventory?0:1}/>
      </label>
    </div>
    <label>Public listing description<textarea name="description" maxLength={2000} defaultValue={item?.description??''}/></label>
    <label>Private authenticity and sourcing reference<textarea name="reference" required maxLength={1000} defaultValue={inventory?.sourcing_reference}/></label>
    <label><input type="checkbox" name="authentic" required/> I have verified these sneakers are authentic.</label>
    <label><input type="checkbox" name="enabled" defaultChecked={inventory?.enabled??false}/> Publish when stock is available</label>
    <PhotoInput userId={userId} existing={Boolean(item)}/>
  </form>;
}

function OrderRow({order,suppliers}:{order:Order;suppliers:Supplier[]}){
  const paid=paidOrderStatuses.includes(order.status);
  const costs=order.detail;
  const revenue=order.amount_cents-costs.refunded_cents;
  const profit=costs.processing_fee_cents===null?null:
    revenue-costs.processing_fee_cents-costs.wholesale_cents-costs.shipping_cents-costs.fulfillment_cents;
  const supplier=suppliers.find(item=>item.id===costs.supplier_id);
  return <details className="panel">
    <summary>{order.sneaker_title||'Sneakers'} · {order.id.slice(0,8)} · {order.status}{order.unit_price_cents!=null&&(order.quantity??1)>1?' · '+order.quantity+' pairs':''}{order.is_dropship?' · Dropship order':''}</summary>
    {paid&&<p>{order.payment_livemode?'Live':'Test'} net sales {dollars(revenue)} · refunds {dollars(costs.refunded_cents)} ·
      {' '}processing fee {costs.processing_fee_cents===null?'pending':dollars(costs.processing_fee_cents)} ·
      {' '}realized profit {profit===null?'pending processing fee':dollars(profit)}</p>}
    <p>Recorded costs · wholesale {dollars(costs.wholesale_cents)} · shipping {dollars(costs.shipping_cents)} · fulfillment {dollars(costs.fulfillment_cents)}</p>
    <p>{supplier?.name??'SoldKicks fulfillment'}{supplier&&!costs.assigned_at?' · awaiting assignment':''}</p>
    {costs.assigned_at&&<p>Assigned {new Date(costs.assigned_at).toLocaleDateString('en-US',{timeZone:'UTC'})} (UTC)</p>}
    {order.shipping_carrier&&<p>{order.shipping_carrier} · {order.tracking_number}</p>}
    {order.shipping&&<details><summary>View shipping address</summary><OrderAddress shipping={order.shipping}/></details>}
    {paid&&revenue>0&&['paid','awaiting_shipment'].includes(order.status)&&
      (order.is_dropship?<Link href="/admin?tab=marketplace#transactions" className="underline">Fulfill via Supplier in Marketplace &amp; Orders</Link>:<form action={fulfillOrder.bind(null,order.id,order.payment_livemode?'live':'test')} className="space-y-3">
        <label>Manual assignment<select name="supplier" defaultValue={costs.supplier_id??''}><SupplierOptions suppliers={suppliers}/></select></label>
        <label>Carrier<select name="carrier">{shippingCarriers.map(carrier=><option key={carrier}>{carrier}</option>)}</select></label>
        <label>Tracking number<input name="tracking" maxLength={40}/></label>
        <button name="intent" value="assign">Save assignment</button>{' '}
        <button name="intent" value="ship">Mark shipped</button>
      </form>)}
  </details>;
}

export default async function OfficialDrops({searchParams}:{searchParams:Promise<{view?:string;page?:string;result?:string;mode?:string}>}){
  const [user,params]=await Promise.all([requireAdministrator(),searchParams]);
  const client=admin();
  const view=params.view==='orders'||params.view==='suppliers'||params.view==='designate'?params.view:'inventory';
  const mode=params.mode==='live'?'live':'test';
  const page=Math.min(1000000,Math.max(1,Number.parseInt(params.page??'',10)||1));
  const from=(page-1)*pageSize;
  const supplierQuery=client.from('official_suppliers').select('id,name,contact,approved,active').order('name').order('id');
  if(view==='suppliers') supplierQuery.range(from,from+pageSize);
  const inventoryQuery=client.from('sneaker_listings').select(listingColumns).order('created_at',{ascending:false})
    .order('id',{ascending:false}).range(from,from+pageSize);
  if(view==='designate') inventoryQuery.is('listing_group_id',null).eq('is_official',false).eq('seller_id',user.id).eq('status','active').eq('listing_type','buy_now');
  else inventoryQuery.eq('is_official',true);
  const [supplierResult,itemResult,orderResult]=await Promise.all([
    supplierQuery,
    view==='inventory'||view==='designate'?inventoryQuery:null,
    view==='orders'?client.from('orders')
      .select('id,status,amount_cents,quantity,unit_price_cents,payment_livemode,is_dropship,sneaker_title,shipping,shipping_carrier,tracking_number,detail:official_order_details!inner(supplier_id,wholesale_cents,shipping_cents,fulfillment_cents,processing_fee_cents,refunded_cents,assigned_at)')
      .eq('is_official',true).eq('payment_livemode',mode==='live').order('created_at',{ascending:false}).order('id',{ascending:false})
      .range(from,from+pageSize):null,
  ]);
  if(supplierResult.error||itemResult?.error||orderResult?.error) throw new Error('Official Drops data unavailable');
  const suppliers=supplierResult.data as Supplier[];
  const items=(itemResult?.data??[]) as Item[];
  const orders=(orderResult?.data??[]) as unknown as Order[];
  const details=new Map<string,Inventory>();
  if(view==='inventory'&&items.length){
    const result=await client.from('official_inventory').select('*').in('listing_id',items.slice(0,pageSize).map(item=>item.id));
    if(result.error) throw new Error('Official inventory data unavailable');
    for(const inventory of result.data) details.set(inventory.listing_id,inventory);
  }
  const rowCount=view==='suppliers'?suppliers.length:view==='orders'?orders.length:items.length;
  const pageLink=(next:number)=>base+'?'+new URLSearchParams({view,mode,page:String(next)});
  return <main className="mx-auto max-w-5xl space-y-5">
    <Link href="/admin">← Admin dashboard</Link>
    <h1>SoldKicks Official Drops</h1>
    <nav aria-label="Official Drops management" className="flex flex-wrap gap-3">
      {([['inventory','Inventory'],['designate','Designate existing listing'],['suppliers','Suppliers'],['orders','Orders and profit']] as const)
        .map(([key,label])=><Link key={key} href={base+'?view='+key} aria-current={view===key?'page':undefined} className="button">{label}</Link>)}
    </nav>
    {params.result&&Object.hasOwn(feedback,params.result)&&<p role="status">{feedback[params.result]}</p>}
    <p role="status" className="panel text-sm">{officialLiveCheckoutEnabled(process.env)
      ?'Live Buy Now checkout goes directly to SoldKicks for published, in-stock Official Drops, including approved supplier-fulfilled inventory. Independent seller checkout, storefront bids, and live auctions remain in Preview.'
      :'Official Drops are in preview. You can prepare inventory before checkout is enabled.'}</p>
    <Link className="button" href="/admin/dropship-suppliers">Dropship Suppliers</Link>
    <datalist id="official-brands">{brands.map(brand=><option key={brand} value={brand}/>)}</datalist>
    {view==='inventory'&&<>
      <MarketPriceEstimator/>
      <details className="panel"><summary>Create official listing</summary><InventoryForm suppliers={suppliers} userId={user.id}/></details>
    </>}
    {(view==='inventory'||view==='designate')&&items.slice(0,pageSize).map(item=><details key={item.id} className="panel">
      <summary>{item.brand} {item.model_name}{item.listing_group_id?' · '+listingSize(item):''} · {dollars(item.price_cents)}{item.is_dropship?' · Dropship Item':''}</summary>
      <InventoryForm item={item} inventory={details.get(item.id)} suppliers={suppliers} userId={user.id}/>
    </details>)}
    {view==='suppliers'&&<>
      <details className="panel"><summary>Add supplier</summary><SupplierForm/></details>
      {suppliers.slice(0,pageSize).map(supplier=><details key={supplier.id} className="panel">
        <summary>{supplier.name} · {supplier.approved?'Approved':'Pending approval'} · {supplier.active?'Active':'Inactive'}</summary>
        <SupplierForm supplier={supplier}/>
      </details>)}
    </>}
    {view==='orders'&&<>
      <nav aria-label="Payment mode" className="flex gap-3">
        <Link className="button" href={base+'?view=orders&mode=live'} aria-current={mode==='live'?'page':undefined}>Live orders</Link>
        <Link className="button" href={base+'?view=orders&mode=test'} aria-current={mode==='test'?'page':undefined}>Test orders</Link>
      </nav>
      <p>Supplier assignments are manual. This dashboard sends no customer information to suppliers.</p>
      {orders.slice(0,pageSize).map(order=><OrderRow key={order.id} order={order} suppliers={suppliers}/>)}
    </>}
    {rowCount===0&&<p className="muted">No records on this page.</p>}
    {(page>1||rowCount>pageSize)&&<nav aria-label="Management pages" className="flex gap-3">
      {page>1&&<Link className="button" href={pageLink(page-1)}>Previous page</Link>}
      {rowCount>pageSize&&<Link className="button" href={pageLink(page+1)}>Next page</Link>}
    </nav>}
  </main>;
}
