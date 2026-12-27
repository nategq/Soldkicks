// Preserve access to receipts, refunds, notices and support even under a site ban.
// A trade restriction independently blocks listing and bidding, not fixed-price purchases.
const trade=['/api/bids','/api/listings','/api/photos','/api/smartscan','/api/supplier-hub'];
const guarded=[...trade,'/api/checkout','/api/order-group','/api/rooms','/api/listing-bid-inquiries','/api/mail',
  '/api/dropwatch/email-follow','/api/supplier-fulfillment/orders'];

function matches(path:string,prefixes:string[]){return prefixes.some(prefix=>path===prefix||path.startsWith(prefix+'/'));}
function writes(method:string){return ['POST','PATCH','PUT','DELETE'].includes(method);}
export function requiresMarketplaceWriteAccess(method:string,path:string){return writes(method)&&matches(path,guarded);}
export function requiresMarketplaceTradeAccess(method:string,path:string){return writes(method)&&matches(path,trade);}
