export const minStorefrontBidSeconds=30;
export const maxStorefrontBidSeconds=7*24*60*60;
export const storefrontTestCardRequired='Save a Stripe test card before placing a Preview bid.';
export const storefrontPreviewNotice='Preview bidding uses a Stripe test card only. No real card holds, payments, or payouts.';

export function storefrontBidWindow(duration:number,publishAt:string|undefined,now=Date.now()){
  if(!Number.isInteger(duration)||duration<minStorefrontBidSeconds||duration>maxStorefrontBidSeconds)
    throw new Error('Choose a bid duration from 30 seconds up to 7 days.');
  const start=publishAt?Date.parse(publishAt):now;
  if(!Number.isFinite(start)||publishAt&&start<=now)
    throw new Error('Choose a publish date and time in the future.');
  const startsAt=new Date(start).toISOString();
  const endsAt=new Date(start+duration*1000).toISOString();
  return {startsAt,endsAt};
}
