export const fulfillmentViews=['waiting','missing-address','supplier-ready'] as const;
export type FulfillmentView=(typeof fulfillmentViews)[number];
export const fulfillmentLabels={
  waiting:'Awaiting shipment',
  'missing-address':'Missing shipping details',
  'supplier-ready':'Supplier orders with an address',
} satisfies Record<FulfillmentView,string>;

type Order={
  status:string;
  payment_livemode:boolean|null;
  is_dropship:boolean|null;
  hasShippingAddress:boolean;
};

export function fulfillmentView(value:unknown):FulfillmentView|null {
  return fulfillmentViews.find(view=>view===value)??null;
}

export function matchesFulfillmentView(order:Order,view:FulfillmentView) {
  const awaiting=order.payment_livemode===true&&
    (order.status==='awaiting_shipment'||order.status==='paid');
  if(!awaiting)return false;
  if(view==='missing-address')return !order.hasShippingAddress;
  if(view==='supplier-ready')return order.is_dropship===true&&order.hasShippingAddress;
  return true;
}

export function fulfillmentCounts(orders:readonly Order[]) {
  return Object.fromEntries(fulfillmentViews.map(view=>[view,orders.filter(order=>matchesFulfillmentView(order,view)).length])) as Record<FulfillmentView,number>;
}
