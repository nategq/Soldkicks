// A short-lived release identifier only. Never put a caller-provided URL in a redirect.
export const listingIntentCookie='sk_dropwatch_listing_intent';
export const listingIntentPath='/auth/studio';
export const listingIntentTtlSeconds=20*60;

export function releaseIntentId(value:unknown){
  return typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
    ?value.toLowerCase():null;
}

export function captureListingIntent(path:string,query:URLSearchParams,requestHeaders:Pick<Headers,'get'>,method:string){
  if(path!=='/sell/post'||method!=='GET'||requestHeaders.get('next-router-prefetch')!==null||
    /prefetch|prerender/i.test([requestHeaders.get('purpose'),requestHeaders.get('sec-purpose')].join(' ')))return null;
  const ids=query.getAll('release');
  return ids.length===1?releaseIntentId(ids[0]):null;
}

export function releaseListingResume(access:unknown,publishedId:unknown){
  const id=releaseIntentId(publishedId);
  if(!id)return null;
  return access==='verified'?'/sell/post?'+new URLSearchParams({release:id}):'/profile?view=seller';
}
