const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @param {{show_id:string,buyer_id:string,room_id:string,title:string}} job */
export function showLiveNotice(job){
  if(!uuid.test(job.show_id)||!uuid.test(job.buyer_id)||!uuid.test(job.room_id)||
    typeof job.title!=='string'||!job.title.trim()||job.title.length>160||/[\u0000-\u001f\u007f]/.test(job.title))return null;
  return {userId:job.buyer_id,kind:'scheduled-show-live',eventId:job.show_id,subject:'A SoldKicks show you bookmarked is live',
    title:'Your bookmarked show is live',message:job.title+' is live now. Join the show on SoldKicks.',
    href:'/live/'+job.room_id,cta:'Watch live',secondaryHref:'/live-shows/alerts',secondaryCta:'Manage show emails'};
}
