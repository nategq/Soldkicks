import {z} from 'zod';
import {admin,validRequestOrigin} from '@/lib/server';
import {emailAlertsConfigured,emailLink,emailRequesterKey,sendDropWatchEmail} from '@/lib/dropwatch-email';

const input=z.object({releaseId:z.uuid(),email:z.email().max(254),zip:z.string().regex(/^\d{5}$/).optional(),consent:z.literal(true)});
export async function POST(request:Request){
  if(!validRequestOrigin(request))return new Response(null,{status:403});
  if(!emailAlertsConfigured())return Response.json({error:'Unavailable'},{status:503});
  const length=Number(request.headers.get('content-length'));
  if(!Number.isSafeInteger(length)||length<=0||length>2000)return new Response(null,{status:400});
  try{
    const body=await request.text();
    if(body.length>2000)return new Response(null,{status:413});
    const parsed=input.safeParse(JSON.parse(body));
    if(!parsed.success)return Response.json({error:'Invalid input'},{status:400});
    const {releaseId,email,zip}=parsed.data;
    const to=email.toLowerCase();
    const client=admin();
    const {data:id,error}=await client.rpc('dropwatch_request_email',{
      p_release:releaseId,p_email:to,p_zip:zip??null,p_requester:emailRequesterKey(request.headers.get('x-vercel-forwarded-for')??request.headers.get('x-forwarded-for')??'unknown'),
    }).abortSignal(AbortSignal.timeout(4000));
    if(error)return Response.json({error:'Unavailable'},{status:503});
    if(typeof id==='string'){
      const sent=await sendDropWatchEmail({
        to,subject:'Confirm your SoldKicks DropWatch release alert',
        text:'Confirm that you want up to three email alerts for this sneaker release on SoldKicks:\n\n'+emailLink('confirm',id)+'\n\nThis link expires in 24 hours. Ignore this message if you did not request it.',
        idempotency:'dropwatch-confirm-'+id+'-'+Math.floor(Date.now()/43200000),
      });
      if(sent){
        const {error:receiptError}=await client.from('dropwatch_email_subscriptions').update({confirmation_sent_at:new Date().toISOString()}).eq('id',id)
          .abortSignal(AbortSignal.timeout(2000));
        if(receiptError)console.error('DropWatch confirmation receipt not saved');
      }else console.error('DropWatch confirmation email not accepted');
    }
    return Response.json({ok:true},{headers:{'Cache-Control':'no-store'}});
  }catch{return Response.json({error:'Invalid request'},{status:400});}
}
