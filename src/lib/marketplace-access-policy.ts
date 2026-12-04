// Keep private account, paid orders, refunds and support readable. A marketplace
// ban stops new commerce, uploads and live-room mutations, not access to receipts.
const guarded=['/api/bids','/api/checkout','/api/listings','/api/rooms','/api/photos',
  '/api/listing-bid-inquiries','/api/smartscan','/api/supplier-hub'];

export function requiresMarketplaceWriteAccess(method:string,path:string){
  return ['POST','PATCH','PUT','DELETE'].includes(method)&&
    guarded.some(prefix=>path===prefix||path.startsWith(prefix+'/'));
}
