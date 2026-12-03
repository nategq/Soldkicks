import 'server-only';
import {admin} from '@/lib/server';

export async function recordPasswordAttempt(email:string,success:boolean){
  try{
    const {error}=await admin().rpc('record_soldkicks_password_attempt',{p_email:email,p_success:success}).abortSignal(AbortSignal.timeout(2000));
    if(error) console.warn('SoldKicks account support counter unavailable',error.code);
  }catch{
    console.warn('SoldKicks account support counter unavailable');
  }
}
export async function recordCompletedPasswordReset(userId:string){
  try{
    const {error}=await admin().rpc('record_soldkicks_password_reset',{p_user:userId}).abortSignal(AbortSignal.timeout(2000));
    if(error) console.warn('SoldKicks password reset reporting unavailable',error.code);
  }catch{
    console.warn('SoldKicks password reset reporting unavailable');
  }
}
