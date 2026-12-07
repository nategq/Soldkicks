import {createHash,timingSafeEqual} from 'node:crypto';
import {purchaseOrderNotices} from './purchase-order-notices.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const hex=/^[a-f0-9]{64}$/;
const qaMail=/^([a-z0-9.]+)\+soldkicksqa[a-z0-9-]{4,60}@gmail\.com$/;
const sender='SoldKicks <support@soldkicks.com>';
const sha256=value=>createHash('sha256').update(value).digest('hex');

function timingMatches(a,b){
  const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);
}
function settings(env){
  if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='soldkicks-auction-winner-charge'||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://uorfkmptxsgwdkezacyc.supabase.co'||
    env.STRIPE_MODE!=='test'||env.LIVE_AUCTION_AUTOPAY_ENABLED==='true'||
    env.RESEND_API_KEY!=='disabled-soldkicks-direct-qa-no-mail'||
    env.SOLDKICKS_QA_ORDER_EMAIL_ENABLED!=='true')return null;
  const {SOLDKICKS_QA_ORDER_EMAIL_TOKEN:token,SOLDKICKS_QA_ORDER_EMAIL_RESEND_KEY:key,
    SOLDKICKS_QA_ORDER_EMAIL_ORDER_ID:orderId,SOLDKICKS_QA_ORDER_EMAIL_BUYER_ID:buyerId,
    SOLDKICKS_QA_ORDER_EMAIL_SELLER_ID:sellerId,SOLDKICKS_QA_ORDER_EMAIL_INBOX_SHA256:ownerHash,
    SOLDKICKS_QA_ORDER_EMAIL_BUYER_TO:buyerTo,SOLDKICKS_QA_ORDER_EMAIL_SELLER_TO:sellerTo,VERCEL_URL:host}=env;
  if(!hex.test(token??'')||!hex.test(ownerHash??'')||token===ownerHash||!/^re_[A-Za-z0-9_-]{10,}$/.test(key??'')||
    ![orderId,buyerId,sellerId].every(x=>uuid.test(x??''))||buyerId===sellerId||
    !/^soldkicks-[a-z0-9-]+-extra-a4a9\.vercel\.app$/.test(host??'')||buyerTo===sellerTo)return null;
  const buyer=qaMail.exec(buyerTo??''),seller=qaMail.exec(sellerTo??'');
  if(!buyer||!seller||buyer[1]!==seller[1]||!timingMatches(sha256(buyer[1]+'@gmail.com'),ownerHash))return null;
  return {token,key,orderId,buyerId,sellerId,buyerTo,sellerTo,origin:'https://'+host};
}
function response(status,value){return Response.json(value,{status,headers:{'Cache-Control':'private,no-store'}});}
// A real POST can be represented by a closed ReadableStream even when the
// client sends no body. Never accept a nonempty length, chunked input or bytes.
async function emptyRequest(request){
  const size=request.headers.get('content-length');
  if((size!==null&&size!=='0')||request.headers.has('transfer-encoding'))return false;
  if(!request.body)return true;
  const reader=request.body.getReader();
  try{
    if((await reader.read()).done)return true;
    await reader.cancel().catch(()=>{});
    return false;
  }finally{reader.releaseLock();}
}


// This handler can only dispatch for the one server-configured, previously-paid
// synthetic order. Never invoke the production send worker or mutate its outbox.
export async function handleSandboxOrderNotice(request,{env,lookup,reserve,mark,render,fetcher=fetch}){
  const c=settings(env);
  if(!c||request.method!=='POST'||new URL(request.url).origin!==c.origin||
    !timingMatches(request.headers.get('authorization')??'','Bearer '+c.token))
    return response(404,{available:false});
  if(!await emptyRequest(request))return response(400,{available:false});
  const order=await lookup(c.orderId,c.buyerId,c.sellerId);
  if(!order||order.id!==c.orderId||order.buyer_id!==c.buyerId||order.seller_id!==c.sellerId||
    !Number.isInteger(order.amount_cents)||order.amount_cents<50||order.amount_cents>1000000)
    return response(404,{available:false});
  const results=[];
  for(const spec of purchaseOrderNotices(order)){
    const content=render({...spec,subject:'[SANDBOX QA — NO REAL CHARGE] '+spec.subject,
      message:'[Private test for the account owner. No real money or shipment.] '+spec.message});
    if(!content)return response(503,{available:false});
    // The shared branded renderer hard-codes the canonical domain. Replace only
    // the known CTA URL with this authenticated deployment for the QA fixture.
    const native=new URL(spec.href,'https://soldkicks.com').href;
    const preview=new URL(spec.href,c.origin).href;
    if(!content.text.includes(native)||!content.html.includes(native))return response(503,{available:false});
    const payload={from:sender,to:[spec.kind==='buyer-order-paid'?c.buyerTo:c.sellerTo],subject:content.subject,
      text:content.text.replace(native,preview),html:content.html.replace(native,preview)};
    const fingerprint=sha256(JSON.stringify(payload));
    const old=await reserve(c.orderId,c.buyerId,c.sellerId,spec.kind,fingerprint);
    if(old?.state!=='claimed'){
      results.push({kind:spec.kind,state:old?.state??'unavailable'});continue;
    }
    if(!uuid.test(old.lease??''))return response(503,{available:false});
    let state='reconcile';
    try{
      const send=await fetcher('https://api.resend.com/emails',{method:'POST',cache:'no-store',redirect:'error',
        signal:AbortSignal.timeout(5000),
        headers:{'Authorization':'Bearer '+c.key,'Content-Type':'application/json',
          'Idempotency-Key':'soldkicks/qa-order/'+c.orderId+'/'+spec.kind},
        body:JSON.stringify(payload)});
      const result=send.ok?await send.json():null;
      if(typeof result?.id==='string'&&uuid.test(result.id)&&
        await mark(c.orderId,c.buyerId,c.sellerId,spec.kind,old.lease,result.id)===true)state='accepted';
      else if(!send.ok&&send.status>=400&&send.status<500&&![408,409,429].includes(send.status))state='provider_rejected';
    }catch{ /* Evidence may be asynchronous. Preserve the lease and idempotency key. */ }
    results.push({kind:spec.kind,state});
  }
  return response(200,{results});
}
