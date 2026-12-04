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
const domain='@soldkicks.com';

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

type Mailbox={user_id:string;handle:string;forward_enabled:boolean};
type ReceivedMail={from?:unknown;subject?:unknown;text?:unknown;html?:unknown;headers?:Record<string,unknown>};
type Store={url:string;key:string};

function serviceStore():Store|null{
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL, key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url&&key?{url:url.replace(/\/+$/,''),key}:null;
}

async function db(store:Store,path:string,init?:RequestInit){
  return fetch(store.url+path,{
    ...init,
    headers:{apikey:store.key,Authorization:'Bearer '+store.key,'Content-Type':'application/json',...init?.headers},
    signal:AbortSignal.timeout(6000),
  });
}

function validAddress(value:string){
  return value.length<=320&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)&&!/[\u0000-\u001f\u007f]/.test(value);
}

function memberText(text:unknown,html:unknown){
  if(typeof text==='string'&&text.trim())return text.slice(0,50_000).replace(/\u0000/g,'');
  if(typeof html!=='string')return '';
  // Input is never rendered as HTML. Scan bounded tokens to avoid unbounded tag backtracking.
  let hidden='';
  return Array.from(html.slice(0,120_000).matchAll(/<\/?[A-Za-z][^<>]*>|[^<]+|</g),([piece])=>{
    const tag=/^<(\/?)([A-Za-z][\w:-]*)\b/.exec(piece);
    if(!tag)return hidden?'':piece;
    const name=tag[2].toLowerCase();
    if(hidden){if(tag[1]&&hidden===name)hidden='';return '';}
    if(!tag[1]&&['head','script','style','title'].includes(name))hidden=name;
    return /^(br|div|p|li|h[1-6]|tr)$/.test(name)?'\n':'';
  }).join('').replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g,(_,x:string)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ','#39':"'" } as Record<string,string>)[x]??'')
    .replace(/\u0000/g,'').trim().slice(0,50_000);
}

function avoidForwardLoop(sender:string,headers:ReceivedMail['headers']){
  if(!validAddress(sender)||[support,feedback,address(process.env.RESEND_FROM_EMAIL??'')].includes(sender)||/^(mailer-daemon|postmaster)@/i.test(sender))return true;
  // Auto-generated mail can still be read in the dashboard. Don't bounce it between accounts.
  const auto=Object.entries(headers??{}).find(([k])=>k.toLowerCase()==='auto-submitted')?.[1];
  return auto!==undefined&&(typeof auto!=='string'||!/^no(?:\s*;.*)?$/i.test(auto.trim()));
}

async function saveMemberMail(
  store:Store, mailbox:Mailbox, id:string, mail:ReceivedMail, sender:string, key:string, from:string, hasAttachments:boolean, messageId:string|null,
){
  const recipient=mailbox.handle+domain;
  const subject=oneLine(mail.subject,250)||'(no subject)';
  const content=memberText(mail.text,mail.html);
  const body=(content||'(No text content.)')+(hasAttachments?'\n\nAttachments are not shown in SoldKicks Mail.':'');
  const inserted=await db(store,'/rest/v1/soldkicks_mail_messages?on_conflict=user_id,direction,provider_id',{
    method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},
    body:JSON.stringify({user_id:mailbox.user_id,direction:'inbound',sender:validAddress(sender)?sender:'Unknown sender',recipient,subject,body:body.slice(0,50_000),status:'received',provider_id:id,internet_message_id:messageId}),
  });
  if(!inserted.ok){
    const error=await inserted.json().catch(()=>null);
    if(error?.code==='P0001'&&error?.message==='soldkicks_mail_inbound_quota'){
      console.warn('SoldKicks Mail inbound capacity reached');return;
    }
    throw new Error('Could not save inbox mail');
  }
  if(!mailbox.forward_enabled||avoidForwardLoop(sender,mail.headers))return;
  const current=await db(store,'/auth/v1/admin/users/'+encodeURIComponent(mailbox.user_id));
  if(current.status===404)return;
  if(!current.ok)throw new Error('Could not verify forwarding destination');
  const user=await current.json();
  const target=typeof user.email==='string'?address(user.email):'';
  if(!user.email_confirmed_at||!validAddress(target)||target.endsWith(domain)||target===sender)return;
  const suffix=id+'-'+mailbox.user_id;
  const reservation=await db(store,'/rest/v1/rpc/soldkicks_mail_reserve_send',{
    method:'POST',body:JSON.stringify({p_user:mailbox.user_id,p_kind:'forward',p_key:suffix}),
  });
  if(!reservation.ok)throw new Error('Could not reserve forwarding quota');
  if(await reservation.json()!==true)return;
  const message=await fetch('https://api.resend.com/emails',{
    method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':'soldkicks/mail-forward/'+suffix},
    body:JSON.stringify({from,to:[target],subject:'[SoldKicks Mail] '+subject,
      text:'Original sender: '+sender+'\nOriginal recipient: '+recipient+'\n\n'+body.slice(0,50_000),
      reply_to:sender,headers:{'Auto-Submitted':'auto-forwarded'}}),
    signal:AbortSignal.timeout(6000),
  });
  if(!message.ok)throw new Error('Could not forward inbox mail');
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
    const otherRecipients=[event.data.cc,event.data.bcc].flatMap(values=>
      Array.isArray(values)?values.filter((v:unknown):v is string=>typeof v==='string').map(address):[],
    );
    const handles=[...new Set([...recipients,...otherRecipients].flatMap((v:string)=>{
      const match=/^([a-z][a-z0-9]{2,23})@soldkicks\.com$/.exec(v);
      return match&&v!==support&&v!==feedback?[match[1]]:[];
    }))].slice(0,50);
    const store=serviceStore();
    let mailboxes:Mailbox[]=[];
    let failed=false;
    if(handles.length&&process.env.SOLDKICKS_MAIL_PAUSED!=='true'){
      if(store){
        try{
          const params=new URLSearchParams({select:'user_id,handle,forward_enabled',handle:'in.('+handles.join(',')+')',suspended_at:'is.null'});
          const found=await db(store,'/rest/v1/soldkicks_mailboxes?'+params);
          if(!found.ok)throw new Error('Could not find inbox');
          mailboxes=await found.json();
        }catch{failed=true;console.error('SoldKicks Mail mailbox lookup failed');}
      }else if(process.env.VERCEL_ENV==='production'){failed=true;}
    }
    if(!recipient&&!mailboxes.length){
      return failed?new Response('Retry',{status:502}):Response.json({ignored:true});
    }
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
    const companySender=[support,feedback,address(from)].includes(sender);
    // Store one copy per owner. Only each owner's own recipient alias is recorded.
    const rawMessageId=event.data.message_id;
    const messageId=typeof rawMessageId==='string'&&rawMessageId.length<=512&&/^<[^<>\s@]+@[^<>\s@]+>$/.test(rawMessageId)
      &&!/[\u0000-\u001f\u007f]/.test(rawMessageId)?rawMessageId:null;
    if(store&&mailboxes.length){
      for(let i=0;i<mailboxes.length;i+=6){
        const saved=await Promise.allSettled(mailboxes.slice(i,i+6).map(mailbox=>
          saveMemberMail(store,mailbox,id,mail,sender,key,from,Boolean(event.data.attachments?.length),messageId),
        ));
        if(saved.some(result=>result.status==='rejected')){failed=true;console.error('SoldKicks Mail inbox routing failed');}
      }
    }
    if(!recipient||companySender)return failed?new Response('Retry',{status:502}):Response.json(mailboxes.length?{stored:true}:{ignored:true});
    const subject=oneLine(mail.subject)||'(no subject)';
    const content=kind==='feedback'?feedbackText(mail.text,mail.html):mail.text;
    const text='Original sender: '+oneLine(mail.from)+'\nOriginal recipient: '+recipient+'\n\n'+(content||'No plain-text message body: view original in Resend Receiving.')+(event.data.attachments?.length?'\n\nAttachments available in Resend Receiving.':'');
    const sent=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':'soldkicks/'+kind+'/'+id},body:JSON.stringify({from,to:[inbox],subject:(kind==='feedback'?'[SoldKicks Feedback] ':'Fwd: ')+subject,text,...( /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(sender)?{reply_to:sender}:{})}),signal:AbortSignal.timeout(10000)});
    if(!sent.ok){console.error('SoldKicks inbound email forwarding failed',sent.status);return new Response('Retry',{status:502});}
    console.info('SoldKicks inbound email forwarded',kind);
    return failed?new Response('Retry',{status:502}):Response.json({forwarded:true});
  }catch{console.error('SoldKicks inbound email processing failed');return new Response('Retry',{status:502});}
}
