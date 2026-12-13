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

// Tracking registration and signed carrier pickup are different events.
export function ordinaryBuyerShipmentStatus(state:unknown,holdReason:unknown,tracking:unknown,pickupAt:unknown) {
  if((state!=='paid'&&state!=='transferred')||(typeof holdReason==='string'&&holdReason.length>0))return null;
  if(typeof tracking!=='string'||tracking.length===0)return 'Tracking not yet recorded';
  if(typeof pickupAt==='string'&&Number.isFinite(Date.parse(pickupAt)))return 'Carrier pickup verified';
  return 'Tracking recorded · carrier pickup not yet verified';
}
