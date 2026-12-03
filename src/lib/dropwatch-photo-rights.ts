const publishers=['Sneaker News','Nice Kicks','Sneaker Bar Detroit','Just Fresh Kicks'];
export function licensedRssPublishers(value=process.env.DROPWATCH_LICENSED_RSS_PUBLISHERS){
  const licensed=new Set((value??'').split(',').map(name=>name.trim()));
  return publishers.filter(name=>licensed.has(name));
}
export function kicksDbPhotosLicensed(value=process.env.DROPWATCH_KICKSDB_IMAGE_RIGHTS){
  return value==='verified';
}
