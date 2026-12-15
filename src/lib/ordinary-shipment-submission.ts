import {z} from 'zod';

export const shipmentCarriers=['USPS','UPS','FedEx','DHL'] as const;
export const ordinaryTrackingSubmission=z.object({
  orderId:z.uuid(),
  carrier:z.enum(shipmentCarriers),
  trackingNumber:z.string().trim().regex(/^[A-Za-z0-9]{4,80}$/).transform(value=>value.toUpperCase()),
}).strict();

export function sellerTrackingEnabled(env:NodeJS.ProcessEnv=process.env){
  return env.ORDINARY_BUY_NOW_SELLER_TRACKING==='1';
}
