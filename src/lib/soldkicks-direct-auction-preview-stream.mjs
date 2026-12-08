import {readAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';
const route='/api/internal/auction-preview-stream';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const reply=(code,state,extra={})=>Response.json({state,...extra},
 {status:code,headers:{'Cache-Control':'private, no-store','Vary':'Cookie, Origin'}});
const callType='livestream';

function readStreamScope(env){
  const base=readAuctionPreviewScope(env);
  const roomId=env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_ROOM_ID;
  const apiKey=env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_API_KEY;
  const apiSecret=env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_API_SECRET;
  if(!base||env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_ISOLATION!=='approved-isolated-livestream-v1'||
    !uuid.test(roomId??'')||!/^[A-Za-z0-9_-]{5,80}$/.test(apiKey??'')||
    !/^[A-Za-z0-9_-]{16,256}$/.test(apiSecret??'')||apiKey===env.STREAM_API_KEY||apiSecret===env.STREAM_API_SECRET||
    apiKey!==env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_APPROVED_APP_KEY)return null;
  return {...base,roomId,apiKey,apiSecret};
}

export async function handleAuctionPreviewStream(request,{env,loadVerifiedViewer,rpc,makeStream}){
  try {
    const scope=readStreamScope(env),url=new URL(request.url);
    if(!scope||request.method!=='POST'||url.origin!==scope.origin||request.headers.get('origin')!==scope.origin||
      url.pathname!==route||url.search||!request.headers.get('content-type')?.startsWith('application/json'))
      return reply(404,'unavailable');
    const reader=request.body?.getReader();if(!reader)return reply(400,'invalid_request');
    let bytes=0,raw='';const decoder=new TextDecoder('utf-8',{fatal:true});
    for(;;){const {done,value}=await reader.read();if(done)break;
      bytes+=value.byteLength;if(bytes>256){await reader.cancel();return reply(400,'invalid_request');}
      raw+=decoder.decode(value,{stream:true});}
    let body;try{body=JSON.parse(raw+decoder.decode());}catch{return reply(400,'invalid_request');}
    if(!body||Object.keys(body).join(',')!=='roomId'||body.roomId!==scope.roomId)return reply(404,'unavailable');
    const user=await loadVerifiedViewer();
    const isHost=user?.id===scope.hostId;
    if(user?.emailVerified!==true||!isHost&&!scope.buyerIds.includes(user?.id))return reply(404,'unavailable');
    const proof=await rpc('soldkicks_auction_preview_assert_scope',{
      p_host:scope.hostId,p_account:scope.sellerAccountId,p_buyers:scope.buyerIds});
    if(proof?.state!=='sandbox_verified'||proof.databaseRef!=='uorfkmptxsgwdkezacyc')return reply(404,'unavailable');
    if(await rpc('soldkicks_auction_preview_check_room_access',{
      p_room:scope.roomId,p_actor:user.id,p_host:scope.hostId,p_account:scope.sellerAccountId,p_action:isHost?'status':'view',
    })!==true)return reply(404,'unavailable');
    // Provision/verify the isolated app, permissions, and its exact call in
    // the dashboard separately. Never create calls/users from this endpoint.
    const stream=makeStream(scope.apiKey,scope.apiSecret);
    const {call,members}=await stream.video.call(callType,scope.roomId).get();
    if(call?.id!==scope.roomId||call.cid!==callType+':'+scope.roomId||call.type!==callType||
      call.created_by?.id!==scope.hostId||call.ended_at||
      !Array.isArray(members)||members.length!==3)return reply(404,'unavailable');
    const roleMap=new Map(members.map(m=>[m?.user_id,m?.role]));
    if(roleMap.size!==3||roleMap.get(scope.hostId)!=='host'||
      scope.buyerIds.some(id=>roleMap.get(id)!=='viewer'))return reply(404,'unavailable');
    const token=stream.generateCallToken({user_id:user.id,call_cids:[call.cid],
      role:isHost?'host':'viewer',validity_in_seconds:300});
    if(typeof token!=='string'||!token)return reply(503,'unavailable');
    return reply(200,'ready',{apiKey:scope.apiKey,token,callType,callId:scope.roomId,userId:user.id,canPublish:isHost});
  }catch{return reply(503,'unavailable');}
}
