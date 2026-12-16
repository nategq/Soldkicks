type Env=Record<string,string|undefined>;
export type PinnedShipping={name:string;address:{line1:string;line2?:string;city:string;state:string;postal_code:string;country:string}};
export const officialFirstSaleListing:string;
export const officialFirstSaleCents:number;
export function officialFirstSaleConfigured(env:Env):boolean;
export function officialFirstSaleShipping(env:Env,input:{listingId:string;buyerId:string;item:unknown}):PinnedShipping|null;
export function officialFirstSaleShippingDigest(shipping:unknown):string|null;
export function officialFirstSaleCardOnly(methods:unknown):boolean;
