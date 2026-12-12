import 'server-only';
import {headers} from 'next/headers';
import {ordinarySandboxWorkspaceHost} from './ordinary-sandbox-auth-origin.mjs';
import {ordinarySandboxHostedAvailable} from './ordinary-seller-sandbox-hosted.mjs';
import {ordinarySandboxEntryAvailable} from './ordinary-seller-sandbox-onboarding.mjs';

export const ordinarySandboxSetupPath='/sell/ordinary-sandbox';
type Viewer={id:string;email_confirmed_at?:string|null;is_anonymous?:boolean};

export function canShowOrdinarySandboxSetup(user:Viewer|null) {
  return ordinarySandboxHostedAvailable()&&ordinarySandboxEntryAvailable(user?{id:user.id,emailVerified:Boolean(user.email_confirmed_at),isAnonymous:user.is_anonymous!==false}:null);
}

// This selects an isolated UI, not any seller, payment or listing authorization.
export async function isOrdinarySandboxWorkspaceActor(user:Viewer|null,env:NodeJS.ProcessEnv=process.env){
 const host=ordinarySandboxWorkspaceHost(user,env);
 return Boolean(host&&(await headers()).get('host')===host);
}
