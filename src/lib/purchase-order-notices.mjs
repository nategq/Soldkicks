// Shared purchase notification specifications. Callers choose delivery boundary.
export function purchaseOrderNotices({id,buyer_id,seller_id,amount_cents}){
  const amount=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(amount_cents/100);
  return [{
    userId:buyer_id,kind:'buyer-order-paid',eventId:id,
    subject:'✅ SoldKicks order confirmed and payment received',title:'Order confirmed. Payment received.',
    message:'We received your payment of '+amount+'. You can view the order and your payment receipt from your SoldKicks purchases.',
    href:'/profile?view=purchases#purchases',cta:'View order and receipt',
  },...(seller_id===buyer_id?[]:[{
    userId:seller_id,kind:'seller-new-sale',eventId:id,
    subject:'🔥 You made a sale on SoldKicks',title:'A new order is paid',
    message:'Payment was confirmed for a SoldKicks sale. Sign in to review the order and next steps. Keep payment and order communication on SoldKicks.',
    href:'/orders/'+id,cta:'View your order',
  }])];
}
