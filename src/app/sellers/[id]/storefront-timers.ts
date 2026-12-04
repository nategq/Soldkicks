export function storefrontAuctionSeconds(endsAt:string|null,now:number){
  const deadline=endsAt?Date.parse(endsAt):Number.NaN;
  return Number.isFinite(deadline)?Math.max(0,Math.ceil((deadline-now)/1000)):0;
}

export function formatStorefrontCountdown(seconds:number){
  const minutes=Math.floor(seconds/60);
  const hours=Math.floor(minutes/60);
  if(hours>=24) return Math.floor(hours/24)+'d '+hours%24+'h';
  if(hours>0) return hours+'h '+minutes%60+'m';
  return minutes+'m '+seconds%60+'s';
}
