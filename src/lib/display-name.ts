export const displayNameRule=/^[A-Za-z0-9_]{3,24}$/;

export function validDisplayName(value:unknown):value is string {
  return typeof value==='string'&&displayNameRule.test(value)&&!/^kicks_[a-f0-9]{18,}$/i.test(value);
}

export function publicChatName(name:string|null|undefined,authorId:string) {
  if(validDisplayName(name))return name;
  let hash=2166136261;
  for(const digit of authorId)hash=Math.imul(hash^digit.charCodeAt(0),16777619);
  return 'Sole'+(hash>>>0).toString(36).slice(-5).toUpperCase().padStart(5,'0');
}
