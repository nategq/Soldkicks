'use client';

import {useActionState} from 'react';
import {updatePassword} from './actions';

export default function ResetForm(){
  const [state,action,pending]=useActionState(updatePassword,{message:''});
  return <form action={action} className="grid gap-4">
    <label>New password<input name="password" type="password" minLength={8} autoComplete="new-password" required/></label>
    <label>Confirm new password<input name="confirm" type="password" minLength={8} autoComplete="new-password" required/></label>
    <button className="primary" disabled={pending}>{pending?'Saving…':'Save new password'}</button>
    {state.message&&<p role="alert">{state.message}</p>}
  </form>;
}
