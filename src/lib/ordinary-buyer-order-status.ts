export function ordinaryBuyerOrderStatus(state:unknown,holdReason:unknown) {
  if(typeof holdReason==='string'&&holdReason.length>0)return 'Under support review';
  switch(state){
    case 'paid':
    case 'transferred':return 'Payment confirmed';
    case 'void':return 'Checkout expired';
    case 'reserved':return 'Awaiting payment confirmation';
    case 'blocked':return 'Order blocked';
    default:return 'Order status unavailable';
  }
}
