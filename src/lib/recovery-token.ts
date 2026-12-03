import {createHmac,timingSafeEqual} from 'node:crypto';

export const recoveryLifetime=15*60;
export const recoveryPath='/account/reset-password';
export const recoveryCookie='soldkicks-password-recovery';

function sign(key:string,userId:string,sessionId:string,expires:number){
  return createHmac('sha256',key).update(JSON.stringify(['soldkicks-recovery-v1',userId,sessionId,expires])).digest('base64url');
}

export function makeRecoveryToken(key:string,userId:string,sessionId:string,now:number){
  const expires=now+recoveryLifetime;
  return expires+'.'+sign(key,userId,sessionId,expires);
}

export function validRecoveryToken(value:string|undefined,key:string,userId:string,sessionId:string,now:number){
  if(!value||!key) return false;
  const match=/^([0-9]{1,12})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if(!match) return false;
  const expires=Number(match[1]);
  if(expires<=now||expires>now+recoveryLifetime) return false;
  const actual=Buffer.from(match[2]);
  const expected=Buffer.from(sign(key,userId,sessionId,expires));
  return timingSafeEqual(actual,expected);
}

export function validNewPassword(password:string,confirmation:string){
  return password===confirmation&&Array.from(password).length>=8&&Buffer.byteLength(password,'utf8')<=72;
}
