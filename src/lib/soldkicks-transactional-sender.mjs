// Application-issued customer notices do not use the owner's inbox,
// customer recipients, Stripe contacts, or a third-party provider fallback.
export const soldKicksSupportReplyTo='support@soldkicks.com';

export function soldKicksTransactionalSender(configured){
  if(typeof configured!=='string'||/[\r\n\u0000-\u001f\u007f]/.test(configured))return null;
  const value=configured.trim();
  const raw=/^[^<>]{1,100}<([^<>]+)>$/.exec(value)?.[1]?.trim()??value;
  if(raw.toLowerCase()!==soldKicksSupportReplyTo)return null;
  return {from:'SoldKicks <'+soldKicksSupportReplyTo+'>',reply_to:soldKicksSupportReplyTo};
}
