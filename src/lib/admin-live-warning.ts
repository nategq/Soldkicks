import 'server-only';
import {soldKicksAdminEmail} from './soldkicks-admin-access.mjs';
import {admin,RequestError} from '@/lib/server';

export async function postOfficialLiveWarning({actor,roomId,audience,reason}:{
  actor:{id:string;email?:string|null;email_confirmed_at?:string|null};roomId:string;audience:'host'|'room';reason:string;
}){
  const adminEmail=soldKicksAdminEmail(actor);
  if(!adminEmail)throw new RequestError('Moderator access required.',403);
  const {data,error}=await admin().rpc('post_marketplace_live_warning',{
    p_actor:actor.id,p_admin_email:adminEmail,p_room:roomId,p_warning_audience:audience,p_reason:reason.trim(),
  });
  if(error?.code==='P0001')throw new RequestError(error.message,409);
  if(error)throw error;
  if(typeof data!=='string')throw new Error('Official Live Room warning was not recorded.');
  return {warningId:data};
}
