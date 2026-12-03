export function checkoutPaymentData(order:{id:string;is_official:boolean;fee_cents:number;stripe_account_id:string}) {
  if(order.is_official){
    if(order.fee_cents!==0 || order.stripe_account_id) throw new Error('Invalid official payment route');
    return {metadata:{official_order_id:order.id}};
  }
  if(!order.stripe_account_id) throw new Error('Missing connected seller account');
  return {application_fee_amount:order.fee_cents,transfer_data:{destination:order.stripe_account_id}};
}

export function refundPaymentData(official:boolean) {
  return official?{}:{reverse_transfer:true,refund_application_fee:true};
}
