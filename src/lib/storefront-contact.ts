import {mailAddress} from './soldkicks-mail-policy';

export type StorefrontContactSource='registered'|'business'|'soldkicks';
export type StorefrontContact={source:StorefrontContactSource;address:string;visible:boolean};
export type StorefrontContactSettings={contact:StorefrontContact|null;registered:string|null;provided:string|null};

export function storefrontContactAddress(value:unknown){
  if(typeof value!=='string'||/[\s<>]/.test(value))return null;
  return mailAddress(value)?value:null;
}

export function storefrontMailActive(env:NodeJS.ProcessEnv){
  return env.VERCEL_ENV==='production'&&env.SOLDKICKS_MAIL_PAUSED!=='true'&&Boolean(
    env.RESEND_WEBHOOK_SECRET?.trim()&&env.RESEND_API_KEY?.trim()&&
    env.RESEND_RECEIVING_API_KEY?.trim()&&env.RESEND_FROM_EMAIL?.trim(),
  );
}

export function storefrontMailto(email:string) {
  // Percent-encode even allowed special local characters; no subject or other fields.
  return 'mailto:'+encodeURIComponent(email).replace('%40','@');
}
