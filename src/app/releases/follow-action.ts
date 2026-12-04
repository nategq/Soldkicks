'use server';

import {revalidatePath} from 'next/cache';
import {db,requireMarketplaceAccess,RequestError,viewer} from '@/lib/server';
import {followTarget,type FollowKind} from '@/lib/dropwatch-alerts';

export type DropWatchFollowState={following:boolean;message:string;failed:boolean};

export async function setDropWatchFollow(kind:FollowKind,rawTarget:string,previous:DropWatchFollowState,form:FormData):Promise<DropWatchFollowState>{
  const failed=(message:string):DropWatchFollowState=>({following:previous.following===true,message,failed:true});
  if((kind!=='release'&&kind!=='brand'&&kind!=='site')||typeof rawTarget!=='string')return failed('Invalid follow target.');
  const target=followTarget(kind,rawTarget);
  if(!target)return failed('Invalid follow target.');
  const intent=form.get('intent');
  if(intent!=='follow'&&intent!=='unfollow')return failed('Invalid alert action.');
  const user=await viewer();
  if(!user||user.is_anonymous)return failed('Log in to manage your drop alerts.');
  try{await requireMarketplaceAccess(user.id);}
  catch(error){if(error instanceof RequestError)return failed(error.message);throw error;}
  const client=await db();
  const following=intent==='follow';
  const {error}=following
    ?await client.from('dropwatch_follows').upsert({user_id:user.id,kind,target},{onConflict:'user_id,kind,target',ignoreDuplicates:true})
    :await client.from('dropwatch_follows').delete().eq('user_id',user.id).eq('kind',kind).eq('target',target);
  if(error)return failed('Could not update this alert. Try again.');
  revalidatePath('/releases');
  revalidatePath('/releases/alerts');
  revalidatePath('/profile');
  if(kind==='release')revalidatePath('/releases/'+target);
  return {following,message:following?'Following. Reminders appear in My Drop Alerts.':'Unfollowed.',failed:false};
}
