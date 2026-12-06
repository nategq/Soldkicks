import {createHmac,timingSafeEqual} from 'node:crypto';

export const soldKicksOrigin='https://soldkicks.com';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const key=()=>process.env.DROPWATCH_EMAIL_SECRET?.trim()??'';
export function emailAlertsConfigured(){
  return process.env.VERCEL_ENV==='production'&&key().length>=32&&Boolean(process.env.RESEND_API_KEY?.trim())&&Boolean(process.env.RESEND_FROM_EMAIL?.trim());
}
function signature(value:string){return createHmac('sha256',key()).update(value).digest('hex');}
function equal(a:string,b:string){
  const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);
}
export function emailCronAuthorized(value:string|null){
  return emailAlertsConfigured()&&equal(value??'','Bearer '+signature('dropwatch-email-cron:v1'));
}
export function emailRequesterKey(ip:string){return signature('requester:'+ip.trim().slice(0,128));}
export type LinkMode='confirm'|'unsubscribe';
export function emailLink(mode:LinkMode,id:string,issue=mode==='confirm'?Math.floor(Date.now()/1000):0){
  const query=new URLSearchParams({mode,id,token:issue+'.'+signature(mode+':'+id+':'+issue)});
  return soldKicksOrigin+'/releases/email?'+query;
}
export function validEmailLink(mode:string,id:string,token:string,now=Math.floor(Date.now()/1000)){
  if(process.env.VERCEL_ENV!=='production'||key().length<32||!uuid.test(id)||(mode!=='confirm'&&mode!=='unsubscribe'))return false;
  const parts=token.match(/^(0|\d{10})\.([a-f0-9]{64})$/);
  if(!parts)return false;
  const issue=Number(parts[1]);
  if(mode==='confirm'&&(issue<=0||now<issue||now-issue>86400))return false;
  if(mode==='unsubscribe'&&issue!==0)return false;
  return equal(parts[2],signature(mode+':'+id+':'+issue));
}

export async function sendDropWatchEmail({to,subject,text,html,idempotency,unsubscribe}:{
  to:string;subject:string;text:string;html?:string;idempotency:string;unsubscribe?:string;
}){
  if(!emailAlertsConfigured())return false;
  try{
    const response=await fetch('https://api.resend.com/emails',{
      method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4500),
      headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY?.trim(),'Content-Type':'application/json','Idempotency-Key':idempotency},
      body:JSON.stringify({from:process.env.RESEND_FROM_EMAIL?.trim(),to:[to],subject,text,...(html?{html}:{}),
        ...(unsubscribe?{headers:{'List-Unsubscribe':'<'+unsubscribe+'>'}}:{})}),
    });
    await response.body?.cancel();
    return response.ok;
  }catch{return false;}
}
