import {isAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';

const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const sequence=x=>typeof x==='string'&&/^(?:0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const controls=/[\p{Cc}\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
const bodyText=x=>typeof x==='string'&&[...x].length>=1&&[...x].length<=300&&!controls.test(x);
const roles=new Set(['host','buyer-1','buyer-2']);
const json=(body,status=200,extra={})=>Response.json(body,{status,headers:{
  'Cache-Control':'private, no-store','Vary':'Origin, Cookie, Sec-Fetch-Site',...extra,
}});
const unavailable=()=>json({state:'unavailable'},404);

async function payload(request){
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??''))return null;
  const stream=request.body?.getReader();
  if(!stream)return null;
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let text='',size=0;
  try{
    for(;;){
      const {done,value}=await stream.read();
      if(done)break;
      size+=value.byteLength;
      if(size>4096){await stream.cancel();return null;}
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  }catch{return null;}
  finally{stream.releaseLock();}
}

function message(x){
  if(!sequence(x?.id)||x.id==='0'||!roles.has(x.role)||!bodyText(x.text)||
    typeof x.createdAt!=='string'||!Number.isFinite(Date.parse(x.createdAt)))return null;
  return {id:x.id,role:x.role,text:x.text,createdAt:x.createdAt};
}

export async function handlePreviewAuctionChat(request,{scope,viewVerifiedSession,rpc}){
  if(!isAuctionPreviewScope(scope))return unavailable();
  const url=new URL(request.url),origin=request.headers.get('origin'),site=request.headers.get('sec-fetch-site');
  if(url.origin!==scope.origin||url.pathname!=='/api/live/direct-auction/chat'||
    ![null,'same-origin'].includes(site)||(origin&&origin!==scope.origin)||
    (request.method==='POST'&&origin!==scope.origin))return unavailable();
  if(!['GET','POST'].includes(request.method))return json({state:'unavailable'},405);
  try{
    const actor=await viewVerifiedSession();
    if(!uuid(actor?.id)||actor.emailVerified!==true||![scope.hostId,...scope.buyerIds].includes(actor.id))
      return unavailable();
    let roomId,after=null,text;
    if(request.method==='POST'){
      if(url.search)return json({state:'invalid_message'},400);
      const body=await payload(request);
      if(!body||Object.keys(body).sort().join(',')!=='roomId,text'||typeof body.text!=='string'||
        !bodyText(body.text.trim()))return json({state:'invalid_message'},400);
      roomId=body.roomId;text=body.text.trim();
    }else{
      const keys=[...url.searchParams.keys()].sort().join(',');
      if(!['roomId','after,roomId'].includes(keys))return json({state:'invalid_room'},400);
      roomId=url.searchParams.get('roomId');after=url.searchParams.get('after');
      if(after!==null&&!sequence(after))return json({state:'invalid_room'},400);
    }
    if(!uuid(roomId))return json({state:'invalid_room'},400);
    const proof=await rpc('soldkicks_auction_preview_assert_scope',{
      p_host:scope.hostId,p_account:scope.sellerAccountId,p_buyers:scope.buyerIds,
    });
    if(proof?.state!=='sandbox_verified'||proof.databaseRef!=='uorfkmptxsgwdkezacyc')return unavailable();
    const args={p_room:roomId,p_actor:actor.id,p_host:scope.hostId,p_account:scope.sellerAccountId};
    if(request.method==='GET'){
      const result=await rpc('soldkicks_auction_preview_chat_list',{...args,p_after:after});
      if(!Array.isArray(result)||result.length>50)return unavailable();
      const messages=result.map(message);
      if(messages.some(x=>!x))return unavailable();
      return json({messages});
    }
    const result=await rpc('soldkicks_auction_preview_chat_post',{...args,p_text:text});
    if(result?.state==='rate_limited')return json({state:'rate_limited'},429,{'Retry-After':'30'});
    const posted=result?.state==='sent'?message(result.message):null;
    return posted?json({message:posted}):unavailable();
  }catch{return json({state:'unavailable'},503);}
}
