export function productionOrderNotifications(env:Record<string,string|undefined>){
  // A mixed-mode deployment can still contain a confirmed live Official order.
  // The notification sender must additionally verify each order's stored mode.
  return env.VERCEL_ENV==='production';
}

export function shipmentNoticeText(carrier:unknown,tracking:unknown){
  if(typeof carrier==='string'&&['USPS','UPS','FedEx','Other'].includes(carrier)&&
    typeof tracking==='string'&&/^[A-Z0-9-]{5,40}$/.test(tracking)){
    return 'Your order has shipped. Carrier: '+carrier+'. Tracking number: '+tracking+'. Sign in to view your order.';
  }
  return 'Your order has shipped. Sign in to see the carrier, tracking number, and order details.';
}
