import 'server-only';
import {ordinarySandboxHostedAvailable} from './ordinary-seller-sandbox-hosted.mjs';
import {ordinarySandboxEntryAvailable} from './ordinary-seller-sandbox-onboarding.mjs';

export const ordinarySandboxSetupPath='/sell/ordinary-sandbox';
type Viewer={id:string;email_confirmed_at?:string|null;is_anonymous?:boolean};

export function canShowOrdinarySandboxSetup(user:Viewer|null) {
  return ordinarySandboxHostedAvailable()&&ordinarySandboxEntryAvailable(user?{id:user.id,emailVerified:Boolean(user.email_confirmed_at),isAnonymous:user.is_anonymous!==false}:null);
}
