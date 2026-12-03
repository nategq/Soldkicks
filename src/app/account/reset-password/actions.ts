'use server';

import {redirect} from 'next/navigation';
import {recordCompletedPasswordReset} from '@/lib/account-support-events';
import {validNewPassword} from '@/lib/recovery-token';
import {clearRecovery,verifiedRecovery} from './security';

type Result={message:string};
export async function updatePassword(_previous:Result,form:FormData):Promise<Result>{
  const auth=await verifiedRecovery();
  if(!auth) redirect('/login?forgot=1&error=recovery');
  const password=form.get('password');
  const confirmation=form.get('confirm');
  if(typeof password!=='string'||typeof confirmation!=='string'||!validNewPassword(password,confirmation)){
    return {message:'Use a matching password of at least 8 characters and no more than 72 bytes.'};
  }
  const {error,data}=await auth.updateUser({password});
  if(error) return {message:'Could not use that password. Try a new, stronger password, or request a new reset link.'};
  if(data.user) await recordCompletedPasswordReset(data.user.id);
  await clearRecovery();
  // Invalidate the recovery session and old refresh tokens when the provider allows it.
  const signOut=await auth.signOut({scope:'global'});
  if(signOut.error) await auth.signOut({scope:'local'});
  redirect('/login?reset=success');
}
