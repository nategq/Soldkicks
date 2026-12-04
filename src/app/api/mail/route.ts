import {z} from 'zod';
import {admin,requireMarketplaceAccess,RequestError,validRequestOrigin,viewer} from '@/lib/server';
import {mailAddress,mailCursor,mailCursorEncode,mailHandle,mailQuota,mailThreadId,preferredMailHandle,utcMailDay} from '@/lib/soldkicks-mail-policy';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const domain='soldkicks.com';
const messages='soldkicks_mail_messages';
const mailboxes='soldkicks_mailboxes';
const unavailable='SoldKicks Mail is temporarily unavailable. Please try again.';
const uuid=z.string().uuid().transform(s=>s.toLowerCase());
const payload=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('claim'),handle:z.string().max(60)}),
  z.strictObject({action:z.literal('forward'),enabled:z.boolean()}),
  z.strictObject({
    action:z.literal('send'),requestId:uuid,to:z.string().max(320).optional(),replyToId:uuid.optional(),
    subject:z.string().trim().min(1).max(160).refine(s=>!/[^\S ]/.test(s)&&!/[\u0000-\u001f\u007f]/.test(s)),
    body:z.string().trim().min(1).max(4000).refine(s=>!s.includes('\u0000')),
  }),
]);
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const answer=(data:unknown,status=200)=>Response.json(data,{status,headers});
const fail=(error:string,status:number)=>answer({error},status);
type Client=ReturnType<typeof admin>;

function mayUse(user:Awaited<ReturnType<typeof viewer>>) {
  return Boolean(user?.email && user.email_confirmed_at && !user.email.toLowerCase().endsWith('@'+domain) &&
    (!('banned_until' in user)||typeof user.banned_until!=='string'||Date.parse(user.banned_until)<=Date.now()));
}

async function box(client:Client,id:string) {
  const {data,error}=await client.from(mailboxes).select('handle,forward_enabled,suspended_at').eq('user_id',id).maybeSingle();
  if(error) throw Error('Mailbox lookup failed');
  return data as {handle:string;forward_enabled:boolean;suspended_at:string|null}|null;
}

export async function GET(request:Request) {
  try {
    if(request.headers.has('origin')&&!validRequestOrigin(request))return fail('Invalid request origin.',403);
    if(request.headers.get('sec-fetch-site')==='cross-site')return fail('Invalid request origin.',403);
    const user=await viewer();
    if(!user)return fail('Sign in to use SoldKicks Mail.',401);
    const empty={verified:mayUse(user),mailbox:null,messages:[],remaining:0,remainingLimit:null,suggestedHandle:null,nextCursor:null};
    if(!empty.verified)return answer(empty);
    const client=admin();
    const mb=await box(client,user.id);
    if(!mb){
      const {data,error}=await client.from('marketplace_profiles').select('username').eq('id',user.id).maybeSingle();
      if(error)throw Error('Profile username lookup failed');
      const suggestedHandle=await preferredMailHandle(data?.username,async handle=>{
        const [valid,claimed]=await Promise.all([
          client.rpc('soldkicks_mail_valid_handle',{p_handle:handle}),
          client.from('soldkicks_mail_alias_registry').select('handle').eq('handle',handle).maybeSingle(),
        ]);
        if(valid.error||claimed.error)throw Error('Preferred mailbox handle lookup failed');
        return valid.data===true&&!claimed.data;
      });
      return answer({...empty,suggestedHandle});
    }
    if(mb.suspended_at)return fail('This mailbox is suspended. Contact SoldKicks Support.',403);
    const params=new URL(request.url).searchParams;
    if(params.get('settings')==='1')return answer({ ...empty,mailbox:{address:mb.handle+'@'+domain,forwardEnabled:mb.forward_enabled} });
    const before=params.get('before');
    const cursor=before?mailCursor(before):null;
    if(before&&!cursor)return fail('Invalid mailbox page.',400);
    let query=client.from(messages).select('id,direction,sender,recipient,subject,body,created_at,status')
      .eq('user_id',user.id).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(31);
    if(cursor)query=query.or('created_at.lt.'+cursor.time+',and(created_at.eq.'+cursor.time+',id.lt.'+cursor.id+')');
    const today=utcMailDay();
    const [rows,personalUsage,sharedUsage]=await Promise.all([
      query,
      client.from('soldkicks_mail_send_reservations').select('request_key',{head:true,count:'exact'})
        .eq('kind','outbound').eq('user_id',user.id).gte('reserved_at',today),
      client.from('soldkicks_mail_send_reservations').select('request_key',{head:true,count:'exact'}).gte('reserved_at',today),
    ]);
    if(rows.error||personalUsage.error||sharedUsage.error||personalUsage.count===null||sharedUsage.count===null)
      throw Error('Mailbox page lookup failed');
    const page=rows.data.slice(0,30);
    const last=page.at(-1);
    return answer({verified:true,mailbox:{address:mb.handle+'@'+domain,forwardEnabled:mb.forward_enabled},
      messages:page,...mailQuota(personalUsage.count,sharedUsage.count),suggestedHandle:null,nextCursor:last&&rows.data.length>30?mailCursorEncode(last.created_at,last.id):null});
  }catch{
    console.error('SoldKicks Mail read failed');
    return fail(unavailable,503);
  }
}

export async function POST(request:Request) {
  try {
    if(!validRequestOrigin(request))return fail('Invalid request origin.',403);
    const user=await viewer();
    if(!user)return fail('Sign in to use SoldKicks Mail.',401);
    try{await requireMarketplaceAccess(user.id);}
    catch(error){if(error instanceof RequestError)return fail(error.message,error.status);throw error;}
    if(!mayUse(user))return fail('Use a verified personal sign-in email to access SoldKicks Mail.',403);
    if(process.env.SOLDKICKS_MAIL_PAUSED==='true')return fail(unavailable,503);
    if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return fail('Use a JSON request.',415);
    const source=await request.text();
    if(source.length>40_000)return fail('Message is too large.',413);
    const input=payload.safeParse(JSON.parse(source));
    if(!input.success)return fail('Check the email address, subject, and message.',400);
    const value=input.data;
    const client=admin();
    const mb=await box(client,user.id);
    if(mb?.suspended_at)return fail('This mailbox is suspended. Contact SoldKicks Support.',403);
    if(value.action==='claim'){
      if(mb)return fail('You already have a SoldKicks address.',409);
      const handle=mailHandle(value.handle);
      if(!handle)return fail('Use 3–24 letters or numbers, starting with a letter.',400);
      const {error}=await client.from(mailboxes).insert({user_id:user.id,handle});
      if(error?.code==='23505'||error?.code==='23514')return fail('That address is unavailable.',409);
      if(error)throw Error('Mailbox creation failed');
      return answer({ok:true,address:handle+'@'+domain},201);
    }
    if(!mb)return fail('Claim your SoldKicks address first.',409);
    if(value.action==='forward'){
      const {error}=await client.from(mailboxes).update({forward_enabled:value.enabled}).eq('user_id',user.id).is('suspended_at',null);
      if(error)throw Error('Forwarding preference update failed');
      return answer({ok:true});
    }
    if(Boolean(value.to)===Boolean(value.replyToId))return fail('Choose one recipient or reply to one message.',400);
    const key=process.env.RESEND_API_KEY?.trim();
    if(!key||process.env.VERCEL_ENV!=='production')return fail(unavailable,503);
    let original:string|undefined;
    let threadId:string|undefined;
    if(value.replyToId){
      const {data,error}=await client.from(messages).select('sender,internet_message_id').eq('user_id',user.id)
        .eq('direction','inbound').eq('id',value.replyToId).maybeSingle();
      if(error)throw Error('Reply lookup failed');
      if(!data)return fail('Message not found.',404);
      original=data.sender;
      threadId=mailThreadId(data.internet_message_id);
    }
    const to=mailAddress(original??value.to??'');
    const from=mb.handle+'@'+domain;
    if(!to||to.toLowerCase()===from)return fail('Enter a different, valid email address.',400);
    const [local,host]=to.toLowerCase().split('@');
    if(host===domain){
      const {data,error}=await client.from(mailboxes).select('handle').eq('handle',local).is('suspended_at',null).maybeSingle();
      if(error)throw Error('Recipient lookup failed');
      if(!data&&!['support','feedback'].includes(local))return fail('This SoldKicks address is not available.',400);
    }else if(!value.replyToId){
      const {data:permitted,error}=await client.rpc('soldkicks_mail_is_order_contact',{p_user:user.id,p_recipient:to});
      if(error)throw Error('Marketplace recipient check failed');
      if(!permitted)return fail('For a new message, use a SoldKicks address or an existing order contact. You can also reply to mail already in your inbox.',400);
    }
    if(/(?:^|[^a-z0-9_.-])(?:cash\.app|venmo\.com|paypal\.me|zellepay\.com|buy\.stripe\.com)\//i.test(value.subject+' '+value.body))
      return fail('Do not request payment by external links. Use SoldKicks checkout.',400);
    const locator=client.from(messages).select('id,sender,recipient,subject,body,status').eq('user_id',user.id)
      .eq('direction','outbound').eq('provider_id',value.requestId);
    const existing=await locator.maybeSingle();
    if(existing.error)throw Error('Delivery status lookup failed');
    if(existing.data&&(existing.data.sender!==from||existing.data.recipient!==to||existing.data.subject!==value.subject||existing.data.body!==value.body)){
      return fail('This send request has already been used. Start a new draft.',409);
    }
    if(existing.data?.status==='sent')return answer({ok:true,id:existing.data.id});
    const {data:reserved,error:reservationError}=await client.rpc('soldkicks_mail_reserve_send',{
      p_user:user.id,p_kind:'outbound',p_key:user.id+':'+value.requestId,
    });
    if(reservationError)throw Error('Mail limit check failed');
    if(!reserved)return fail('The mailbox sending limit was reached or this request expired. Try again later.',429);

    if(!existing.data){
      const {error}=await client.from(messages).upsert({
        user_id:user.id,direction:'outbound',sender:from,recipient:to,subject:value.subject,body:value.body,
        provider_id:value.requestId,status:'queued',
      },{onConflict:'user_id,direction,provider_id',ignoreDuplicates:true});
      if(error)throw Error('Could not save outbound mail');
    }
    // Re-read the winning row before sending so simultaneous retries cannot change the recipient or content.
    const pending=await client.from(messages).select('id,sender,recipient,subject,body,status').eq('user_id',user.id)
      .eq('direction','outbound').eq('provider_id',value.requestId).single();
    if(pending.error)throw Error('Delivery reservation lookup failed');
    if(pending.data.sender!==from||pending.data.recipient!==to||pending.data.subject!==value.subject||pending.data.body!==value.body)
      return fail('This send request has already been used. Start a new draft.',409);
    if(pending.data.status==='sent')return answer({ok:true,id:pending.data.id});
    const replyHeaders=threadId?{'In-Reply-To':threadId,References:threadId}:undefined;
    const sent=await fetch('https://api.resend.com/emails',{
      method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':'soldkicks/mail/'+user.id+'/'+value.requestId},
      body:JSON.stringify({from:'SoldKicks member ('+mb.handle+') <'+from+'>',to:[to],reply_to:from,
        subject:value.subject,text:value.body+'\n\nSent by a SoldKicks member, not SoldKicks Support. Report abuse to support@soldkicks.com.',
        ...(replyHeaders?{headers:replyHeaders}:{}),
      }),signal:AbortSignal.timeout(6500),
    });
    if(!sent.ok){
      if(sent.status>=400&&sent.status<500&&sent.status!==429&&sent.status!==409){
        await client.from(messages).update({status:'failed'}).eq('user_id',user.id).eq('id',pending.data.id).neq('status','sent');
      }
      console.warn('SoldKicks Mail provider rejected a send',sent.status);
      return fail(sent.status===429?'Email delivery limits were reached. Try again later.':'This message was not confirmed sent. Retry without changing it.',sent.status===429?429:502);
    }
    const receipt=await sent.json().catch(()=>null);
    if(typeof receipt?.id!=='string'||!receipt.id)return fail('This send could not be confirmed. Retry without changing it.',502);
    const {error}=await client.from(messages).update({status:'sent'}).eq('user_id',user.id).eq('id',pending.data.id);
    if(error)throw Error('Delivery receipt could not be saved');
    return answer({ok:true,id:pending.data.id});
  }catch(error){
    if(error instanceof SyntaxError)return fail('Invalid mail request.',400);
    console.error('SoldKicks Mail write could not be confirmed');
    return fail(unavailable,503);
  }
}
