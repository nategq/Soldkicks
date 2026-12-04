export function mailHandle(value:string) {
  const normalized=value.trim().toLowerCase();
  return /^[a-z][a-z0-9]{2,23}$/.test(normalized)?normalized:null;
}

export function mailAddress(value:string) {
  const clean=(value.match(/<([^<>]+)>$/)?.[1]??value).trim();
  if(clean.length>254||/[\r\n]/.test(value))return null;
  const [local,domain,...extra]=clean.split('@');
  if(!local||!domain||extra.length||local.length>64||
    !/^[A-Z0-9!#$%&'*+_^\x60{|}~=-]+(?:\.[A-Z0-9!#$%&'*+_^\x60{|}~=-]+)*$/i.test(local)||
    !/^(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,63}$/i.test(domain))return null;
  return local+'@'+domain.toLowerCase();
}

export function mailThreadId(value:unknown) {
  return typeof value==='string'&&value.length<=512&&/^<[^\s<>@]+@[^\s<>@]+>$/.test(value)?value:undefined;
}

export function utcMailDay() {
  return new Date().toISOString().slice(0,10)+'T00:00:00.000Z';
}

export function mailCursorEncode(time:string,id:string){
  return Buffer.from(time+'|'+id,'utf8').toString('base64url');
}

export function mailCursor(query:string){
  if(!/^[A-Za-z0-9_-]{12,150}$/.test(query))return null;
  const [time,id,...extra]=Buffer.from(query,'base64url').toString('utf8').split('|');
  if(extra.length||!time||!id||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(time)||
    !Number.isFinite(Date.parse(time))||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return null;
  return {time,id};
}

export type MailQuotaLimit='personal'|'shared'|'both';

export function mailQuota(personalUsed:number, sharedUsed:number):{remaining:number;remainingLimit:MailQuotaLimit}{
  const personal=Math.max(0,10-personalUsed);
  const shared=Math.max(0,15-sharedUsed);
  return {remaining:Math.min(personal,shared),remainingLimit:personal===shared?'both':personal<shared?'personal':'shared'};
}

export async function preferredMailHandle(username:unknown, isAvailable:(handle:string)=>Promise<boolean>){
  const handle=typeof username==='string'?mailHandle(username):null;
  return handle&&await isAvailable(handle)?handle:null;
}
