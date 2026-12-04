const publishers=['Sneaker News','Nice Kicks','Sneaker Bar Detroit','Just Fresh Kicks'];
export function licensedRssPublishers(value=process.env.DROPWATCH_LICENSED_RSS_PUBLISHERS){
  const licensed=new Set((value??'').split(',').map(name=>name.trim()));
  return publishers.filter(name=>licensed.has(name));
}
export function rapidApiPhotosLicensed(value=process.env.DROPWATCH_RAPIDAPI_IMAGE_RIGHTS){
  return value==='verified';
}

export function stockXPhotosLicensed(value=process.env.DROPWATCH_STOCKX_IMAGE_RIGHTS){return value==='verified';}
export function rapidApiCredentialVerified(value=process.env.DROPWATCH_RAPIDAPI_KEY_ROTATED){return value==='verified';}
