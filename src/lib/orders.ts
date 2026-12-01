export const paidOrderStatuses = ['paid', 'awaiting_shipment', 'shipped', 'delivered'];
export const shippingCarriers = ['USPS', 'UPS', 'FedEx', 'Other'] as const;

const statusLabels: Record<string, string> = {
  paid: 'Awaiting shipment',
  awaiting_shipment: 'Awaiting shipment',
  shipped: 'Shipped',
  delivered: 'Delivered',
  pending: 'Payment pending',
  expired: 'Checkout expired',
};

export function orderStatusLabel(status: string) {
  return statusLabels[status] ?? status;
}

export function trackingUrl(carrier: string, tracking: string) {
  const number = encodeURIComponent(tracking);
  switch (carrier) {
    case 'USPS': return 'https://tools.usps.com/go/TrackConfirmAction?tLabels=' + number;
    case 'UPS': return 'https://www.ups.com/track?tracknum=' + number;
    case 'FedEx': return 'https://www.fedex.com/fedextrack/?trknbr=' + number;
    default: return null;
  }
}
