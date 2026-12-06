export const bagLimit=20;
export const maxBagQuantity=10_000;
export const bagStorageKey='soldkicks_shopping_bag_v1';
export const bagPendingKey='soldkicks_shopping_bag_pending_v1';
export type BagEntry={listingId:string;quantity:number};
export type BagProduct={
  id:string;sellerId:string;sellerName:string;official:boolean;title:string;photo:string|null;
  size:string;condition:string;unitPriceCents:number;available:number;shippingEstimate:string;shippingCostCents:number|null;
  singleCheckout:boolean;
};
export const isBagId=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export function readBag(value:string|null):BagEntry[]{
  let raw:unknown;
  try{raw=JSON.parse(value??'[]');}catch{return [];}
  if(!Array.isArray(raw))return [];
  const seen=new Set<string>(),entries:BagEntry[]=[];
  for(const item of raw){
    if(!item||!isBagId(item.listingId)||!Number.isInteger(item.quantity)||item.quantity<1)continue;
    const listingId=item.listingId.toLowerCase();
    if(seen.has(listingId))continue;
    seen.add(listingId);
    entries.push({listingId,quantity:Math.min(item.quantity,maxBagQuantity)});
    if(entries.length===bagLimit)break;
  }
  return entries;
}
export function addBagEntry(entries:BagEntry[],listingId:string,quantity:number,available:number){
  if(!isBagId(listingId)||!Number.isInteger(quantity)||!Number.isInteger(available)||quantity<1||available<1)return null;
  listingId=listingId.toLowerCase();
  const old=entries.find(entry=>entry.listingId===listingId);
  const max=Math.min(available,maxBagQuantity);
  if((!old&&entries.length>=bagLimit)||(old?.quantity??0)+quantity>max)return null;
  return old?entries.map(entry=>entry===old?{...entry,quantity:entry.quantity+quantity}:entry):[...entries,{listingId,quantity}];
}
export function groupBag(entries:BagEntry[],products:BagProduct[]){
  const byId=new Map(products.map(item=>[item.id,item]));
  const groups=new Map<string,{key:string;name:string;rows:{entry:BagEntry;product:BagProduct}[]}>();
  const missing:BagEntry[]=[];
  for(const entry of entries){
    const product=byId.get(entry.listingId);
    if(!product){missing.push(entry);continue;}
    const key=product.official?'official':product.sellerId;
    const group=groups.get(key)??{key,name:product.sellerName,rows:[]};
    groups.set(key,group);
    group.rows.push({entry,product});
  }
  return {groups:[...groups.values()],missing};
}
export function consumePaidBagOrder(entries:BagEntry[],pending:string|null,orderId:string,listingId:string){
  if(!isBagId(orderId)||!isBagId(listingId)||pending!==orderId+':'+listingId)return null;
  return entries.flatMap(entry=>entry.listingId!==listingId?[entry]:entry.quantity===1?[]:[{...entry,quantity:entry.quantity-1}]);
}
