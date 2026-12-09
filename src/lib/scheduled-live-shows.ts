import 'server-only';
import {admin,configured,viewer} from '@/lib/server';

export type UpcomingShow={
  id:string;title:string;scheduled_at:string;seller_name:string;bookmarked:boolean;email:boolean;
};
export type HostShow={id:string;title:string;scheduled_at:string;armed:boolean};
export type ShowNotice={id:string;title:string;scheduled_at:string;started_at:string|null;room_id:string|null;bookmarked:boolean;email:boolean};

export async function loadUpcomingShows(){
  if(!configured())return {shows:[] as UpcomingShow[],signedIn:false};
  const user=await viewer();
  const signedIn=Boolean(user?.email_confirmed_at&&user.is_anonymous===false);
  const response=await admin().rpc('soldkicks_upcoming_shows',{p_actor:signedIn?user?.id:null})
    .abortSignal(AbortSignal.timeout(2500));
  return {shows:(response.error?[]:(response.data??[])) as UpcomingShow[],signedIn};
}
