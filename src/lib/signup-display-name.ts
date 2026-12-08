import type {SupabaseClient,User} from '@supabase/supabase-js';
import {validDisplayName} from './display-name';

export async function claimSignupDisplayName(client:SupabaseClient,user:User|null) {
  const requestedName=user?.user_metadata?.requested_display_name;
  if(!user?.email_confirmed_at||!validDisplayName(requestedName))return 'skip';
  // A transient profile error must not prevent email verification or sign-in.
  try{
    const {data:profile}=await client.rpc('my_marketplace_profile').single<{username:string}>();
    if(profile?.username!=='kicks_'+user.id.replaceAll('-',''))return 'skip';
    const {error}=await client.rpc('change_my_username',{p_name:requestedName});
    if(!error)return 'saved';
    return error.code==='23505'||/taken|already exists|duplicate/i.test(error.message)?'taken':'skip';
  }catch{
    return 'skip';
  }
}
