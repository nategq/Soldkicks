import {createHmac,timingSafeEqual} from 'node:crypto';

export const runtime = 'nodejs';

function verified(request: Request, body: string, secret: string) {
  const id=request.headers.get('svix-id');
  const timestamp=request.headers.get('svix-timestamp');
  const signature=request.headers.get('svix-signature');
  if(!id||!timestamp||!signature||!/^\d+$/.test(timestamp)||Math.abs(Date.now()/1000-Number(timestamp))>300||!secret.startsWith('whsec_')) return false;
  const expected=createHmac('sha256',Buffer.from(secret.slice(6),'base64')).update(id+'.'+timestamp+'.'+body).digest();
  return signature.split(' ').some(value=>{
    const [version,encoded]=value.split(',');
    if(version!=='v1'||!encoded)return false;
    const actual=Buffer.from(encoded,'base64');
    return actual.length===expected.length&&timingSafeEqual(actual,expected);
  });
}

const support='support@soldkicks.com';
const feedback='feedback@soldkicks.com';
const inbox='soldkicksofficial@gmail.com';

function address(value:string){return (value.match(/<([^<>]+)>$/)?.[1]??value).trim().toLowerCase();}
function oneLine(value:unknown, max=500){return typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,max):'';}
function feedbackText(text:unknown,html:unknown){
  if(typeof text==='string' && text.trim())return text.slice(0,50_000);
  if(typeof html!=='string')return '';
  // The extracted content is forwarded only as text, never rendered as HTML.
  return html.slice(0,120_000)
    .replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'')
    .replace(/<br\s*\/?\s*>|<\/(?:p|div|li|tr|h[1-6])\s*>/gi,'\n')
    .replace(/<[^>]*>/g,'')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g,(_,x:string)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ','#39':"'"} as Record<string,string>)[x]??'')
    .trim().slice(0,50_000);
}

export async function POST(request:Request){
  const secret=process.env.RESEND_WEBHOOK_SECRET;
  const key=process.env.RESEND_API_KEY;
  const readKey=process.env.RESEND_RECEIVING_API_KEY?.trim();
  const from=process.env.RESEND_FROM_EMAIL;
  if(!secret||!key||!readKey||!from)return new Response('Not configured',{status:503});
  const body=await request.text();
  if(!verified(request,body,secret))return new Response('Invalid signature',{status:401});
  try{
    const event=JSON.parse(body);
    if(event.type!=='email.received')return Response.json({ignored:true});
    const id=event.data?.email_id;
    if(typeof id!=='string'||! /^[a-f0-9-]{36}$/i.test(id))return new Response('Invalid email id',{status:400});
    const recipients=Array.isArray(event.data.to)?event.data.to.filter((v:unknown):v is string=>typeof v==='string').map(address):[];
    // Send one copy if both aliases are addressed; keep the existing support route.
    const recipient=recipients.includes(support)?support:recipients.includes(feedback)?feedback:null;
    if(!recipient)return Response.json({ignored:true});
    const kind=recipient===feedback?'feedback':'support';
    const response=await fetch('https://api.resend.com/emails/receiving/'+id,{headers:{Authorization:'Bearer '+readKey},signal:AbortSignal.timeout(10000)});
    if(!response.ok){
      const error=await response.json().catch(()=>null);
      const name=typeof error?.name==='string'&&/^[a-z_]{1,80}$/.test(error.name)?error.name:'unknown';
      const message=typeof error?.message==='string'?error.message:'';
      const safeMessage=message.replace(/re_[A-Za-z0-9_-]+/g,'[redacted]').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,'[redacted]').replace(/[a-f0-9]{8}-[a-f0-9-]{27}/gi,'[id]').slice(0,240);
      console.error('SoldKicks inbound email retrieval failed',response.status,name,safeMessage);
      return new Response('Retry',{status:502});
    }
    const mail=await response.json();
    const sender=typeof mail.from==='string'?address(mail.from):'';
    if([support,feedback,address(from)].includes(sender))return Response.json({ignored:true});
    const subject=oneLine(mail.subject)||'(no subject)';
    const content=kind==='feedback'?feedbackText(mail.text,mail.html):mail.text;
    const text='Original sender: '+oneLine(mail.from)+'\nOriginal recipient: '+recipient+'\n\n'+(content||'No plain-text message body: view original in Resend Receiving.')+(event.data.attachments?.length?'\n\nAttachments available in Resend Receiving.':'');
    const sent=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':'soldkicks/'+kind+'/'+id},body:JSON.stringify({from,to:[inbox],subject:(kind==='feedback'?'[SoldKicks Feedback] ':'Fwd: ')+subject,text,...( /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(sender)?{reply_to:sender}:{})}),signal:AbortSignal.timeout(10000)});
    if(!sent.ok){console.error('SoldKicks inbound email forwarding failed',sent.status);return new Response('Retry',{status:502});}
    console.info('SoldKicks inbound email forwarded',kind);
    return Response.json({forwarded:true});
  }catch{console.error('SoldKicks inbound email processing failed');return new Response('Retry',{status:502});}
}
