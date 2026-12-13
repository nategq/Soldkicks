export const buyerOrderFilters=[
  {id:'all',label:'All orders'},
  {id:'pending',label:'Payment pending'},
  {id:'preparing',label:'Awaiting shipment'},
  {id:'shipped',label:'Shipped'},
  {id:'delivered',label:'Delivered'},
  {id:'other',label:'Other statuses'},
] as const;

type BuyerOrderFilter=(typeof buyerOrderFilters)[number]['id'];

function orderFilter(status:string):Exclude<BuyerOrderFilter,'all'>{
  switch(status){
    case 'pending': return 'pending';
    case 'paid':
    case 'awaiting_shipment': return 'preparing';
    case 'shipped': return 'shipped';
    case 'delivered': return 'delivered';
    default: return 'other';
  }
}

export function buyerOrderActivity<T extends {status:string}>(orders:readonly T[],status:string|undefined){
  const selected=buyerOrderFilters.find(filter=>filter.id===status)??buyerOrderFilters[0];
  const counts:Record<BuyerOrderFilter,number>={all:orders.length,pending:0,preparing:0,shipped:0,delivered:0,other:0};
  const visible=orders.filter(order=>{
    const bucket=orderFilter(order.status);
    counts[bucket]++;
    return selected.id==='all'||selected.id===bucket;
  });
  return {selected,counts,visible};
}

export function buyerOrderActivityHref(filter:BuyerOrderFilter){
  return '/profile?view=purchases'+(filter==='all'?'':'&purchaseStatus='+filter)+'#purchases';
}
